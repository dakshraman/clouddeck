package workers

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"clouddeck/agent/internal/apierr"
)

func TestIsProtectedUnit(t *testing.T) {
	protected := []string{
		"clouddeck-agent.service",
		"clouddeck-panel.service",
		"clouddeck-agent",
		"clouddeck-panel",
		"nginx.service",
		"mysql.service",
		"mariadb.service",
		"postgresql.service",
		"redis.service",
		"php8.3-fpm.service",
		"systemd-journald.service",
	}
	for _, u := range protected {
		if !IsProtectedUnit(u) {
			t.Errorf("IsProtectedUnit(%q) = false, want true", u)
		}
	}

	unprotected := []string{
		"clouddeck-app-example.com-api.service",
		"clouddeck-worker-example-com-queue.service",
	}
	for _, u := range unprotected {
		if IsProtectedUnit(u) {
			t.Errorf("IsProtectedUnit(%q) = true, want false", u)
		}
	}
}

func TestProbeHostLimitsCapability(t *testing.T) {
	tmp := t.TempDir()
	cgPath := filepath.Join(tmp, "cgroup.controllers")
	if err := os.WriteFile(cgPath, []byte("cpu memory\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	allFound := func(name string) (string, error) {
		return "/usr/bin/" + name, nil
	}

	cap := probeHostLimitsCapability(cgPath, allFound)
	if !cap.Supported || !cap.CgroupV2 || !cap.Systemctl || !cap.SystemdRun {
		t.Fatalf("expected full capability, got %+v", cap)
	}

	// Missing cgroups v2
	capNoCG := probeHostLimitsCapability(filepath.Join(tmp, "missing"), allFound)
	if capNoCG.Supported || capNoCG.CgroupV2 || !strings.Contains(capNoCG.UnsupportedReason, "cgroups v2") {
		t.Fatalf("expected missing cgroups v2, got %+v", capNoCG)
	}

	// Missing systemd-run
	noSystemdRun := func(name string) (string, error) {
		if name == "systemd-run" {
			return "", errors.New("not found")
		}
		return "/usr/bin/" + name, nil
	}
	capNoRun := probeHostLimitsCapability(cgPath, noSystemdRun)
	if capNoRun.Supported || capNoRun.SystemdRun || !strings.Contains(capNoRun.UnsupportedReason, "systemd-run") {
		t.Fatalf("expected missing systemd-run, got %+v", capNoRun)
	}
}

func TestLimitsSharedPoolVsIsolatedAndApplyRollback(t *testing.T) {
	mgr, dir := newTestManager(t)
	ctx := context.Background()
	domain := "example.com"

	// Initially no units exist -> shared_pool.
	got, err := mgr.GetLimits(domain)
	if err != nil {
		t.Fatalf("GetLimits shared_pool: %v", err)
	}
	if got.AttributionMode != AttributionSharedPool {
		t.Errorf("AttributionMode = %q, want %q", got.AttributionMode, AttributionSharedPool)
	}
	if !got.Supported {
		t.Errorf("Supported = false in DryRun, want true")
	}
	if got.Active {
		t.Errorf("Active = true initially, want false")
	}

	// Preview on shared_pool should not apply and should explain protection.
	prevShared, err := mgr.PreviewLimits(domain, LimitsRequest{MemoryMaxMB: 512, CPUQuotaPercent: 100})
	if err != nil {
		t.Fatalf("PreviewLimits shared_pool: %v", err)
	}
	if prevShared.CanApply {
		t.Errorf("PreviewLimits shared_pool CanApply = true, want false")
	}

	// Apply on shared_pool must be rejected to protect shared services.
	if _, err := mgr.ApplyLimits(ctx, domain, LimitsRequest{MemoryMaxMB: 512}); err == nil {
		t.Fatalf("expected error applying limits to shared_pool")
	} else if ae, ok := apierr.As(err); !ok || ae.Status != 409 {
		t.Fatalf("expected 409 conflict, got %v", err)
	}

	// Create an isolated worker unit (and a protected unit in the same unit dir).
	if _, err := mgr.Create(ctx, domain, CreateRequest{
		Name:    "queue",
		Command: "php artisan queue:work",
	}); err != nil {
		t.Fatalf("Create worker: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "units", "clouddeck-agent.service"), []byte("[Service]\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	gotIso, err := mgr.GetLimits(domain)
	if err != nil {
		t.Fatalf("GetLimits isolated: %v", err)
	}
	if gotIso.AttributionMode != AttributionIsolated {
		t.Errorf("AttributionMode = %q, want %q", gotIso.AttributionMode, AttributionIsolated)
	}
	if len(gotIso.TargetUnits) != 1 || gotIso.TargetUnits[0] != "clouddeck-worker-example-com-queue.service" {
		t.Errorf("unexpected TargetUnits: %+v", gotIso.TargetUnits)
	}

	// Preview on isolated site does not write drop-ins.
	req1 := LimitsRequest{MemoryHighMB: 256, MemoryMaxMB: 512, CPUQuotaPercent: 150}
	preview, err := mgr.PreviewLimits(domain, req1)
	if err != nil {
		t.Fatalf("PreviewLimits isolated: %v", err)
	}
	if !preview.CanApply {
		t.Errorf("PreviewLimits isolated CanApply = false, want true")
	}
	dropInPath := filepath.Join(dir, "units", "clouddeck-worker-example-com-queue.service.d", limitsDropInName)
	if _, err := os.Stat(dropInPath); !os.IsNotExist(err) {
		t.Fatalf("PreviewLimits should not create drop-in file")
	}

	// Apply v1 limits.
	applied1, err := mgr.ApplyLimits(ctx, domain, req1)
	if err != nil {
		t.Fatalf("ApplyLimits v1: %v", err)
	}
	if !applied1.Active || applied1.MemoryHighMB != 256 || applied1.MemoryMaxMB != 512 || applied1.CPUQuotaPercent != 150 {
		t.Fatalf("unexpected applied1: %+v", applied1)
	}
	dropInBytes, err := os.ReadFile(dropInPath)
	if err != nil {
		t.Fatalf("read drop-in: %v", err)
	}
	dropInStr := string(dropInBytes)
	for _, want := range []string{"MemoryHigh=256M", "MemoryMax=512M", "CPUQuota=150%"} {
		if !strings.Contains(dropInStr, want) {
			t.Errorf("drop-in missing %q:\n%s", want, dropInStr)
		}
	}

	// Ensure protected unit received no drop-in.
	if _, err := os.Stat(filepath.Join(dir, "units", "clouddeck-agent.service.d")); !os.IsNotExist(err) {
		t.Fatalf("protected unit clouddeck-agent.service should never have a drop-in")
	}

	// Apply v2 limits, then rollback should restore v1 limits.
	req2 := LimitsRequest{MemoryHighMB: 384, MemoryMaxMB: 768, CPUQuotaPercent: 200}
	if _, err := mgr.ApplyLimits(ctx, domain, req2); err != nil {
		t.Fatalf("ApplyLimits v2: %v", err)
	}
	rolled1, err := mgr.RollbackLimits(ctx, domain)
	if err != nil {
		t.Fatalf("RollbackLimits to v1: %v", err)
	}
	if !rolled1.Active || rolled1.MemoryHighMB != 256 || rolled1.MemoryMaxMB != 512 || rolled1.CPUQuotaPercent != 150 {
		t.Fatalf("expected rollback to v1, got %+v", rolled1)
	}

	// Second rollback removes active limits and drop-in.
	rolled2, err := mgr.RollbackLimits(ctx, domain)
	if err != nil {
		t.Fatalf("RollbackLimits clear: %v", err)
	}
	if rolled2.Active || rolled2.MemoryHighMB != 0 || rolled2.MemoryMaxMB != 0 || rolled2.CPUQuotaPercent != 0 {
		t.Fatalf("expected cleared limits, got %+v", rolled2)
	}
	if _, err := os.Stat(dropInPath); !os.IsNotExist(err) {
		t.Fatalf("expected drop-in to be removed after final rollback")
	}

	// Third rollback returns 404.
	if _, err := mgr.RollbackLimits(ctx, domain); err == nil {
		t.Fatalf("expected error on rollback with no active limits")
	} else if ae, ok := apierr.As(err); !ok || ae.Status != 404 {
		t.Fatalf("expected 404, got %v", err)
	}
}

func TestLimitsUnsupportedHostGraceful(t *testing.T) {
	mgr, _ := newTestManager(t)
	orig := limitsCapabilityProbe
	limitsCapabilityProbe = func() LimitsCapability {
		return LimitsCapability{
			Supported:         false,
			UnsupportedReason: "cgroups v2 unavailable",
		}
	}
	t.Cleanup(func() { limitsCapabilityProbe = orig })

	got, err := mgr.GetLimits("example.com")
	if err != nil {
		t.Fatalf("GetLimits unsupported should not error: %v", err)
	}
	if got.Supported || got.UnsupportedReason != "cgroups v2 unavailable" {
		t.Fatalf("unexpected GetLimits unsupported response: %+v", got)
	}

	prev, err := mgr.PreviewLimits("example.com", LimitsRequest{MemoryMaxMB: 256})
	if err != nil {
		t.Fatalf("PreviewLimits unsupported should not error: %v", err)
	}
	if prev.CanApply || prev.Supported {
		t.Fatalf("expected CanApply=false, Supported=false, got %+v", prev)
	}

	if _, err := mgr.ApplyLimits(context.Background(), "example.com", LimitsRequest{MemoryMaxMB: 256}); err == nil {
		t.Fatalf("expected ApplyLimits on unsupported host to error")
	} else if ae, ok := apierr.As(err); !ok || ae.Status != 422 {
		t.Fatalf("expected 422, got %v", err)
	}
}

func TestLimitsValidation(t *testing.T) {
	mgr, _ := newTestManager(t)
	cases := []LimitsRequest{
		{},                                    // empty
		{MemoryHighMB: 32},                    // too low
		{MemoryHighMB: 512, MemoryMaxMB: 256}, // high > max
		{CPUQuotaPercent: 9999},               // too high
	}
	for i, tc := range cases {
		if _, err := mgr.PreviewLimits("example.com", tc); err == nil {
			t.Errorf("case %d (%+v): expected validation error", i, tc)
		}
	}
}
