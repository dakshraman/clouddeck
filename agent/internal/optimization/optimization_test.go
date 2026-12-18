package optimization

import (
	"context"
	"testing"

	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/configops"
)

func TestComputeMemoryBudget512MB(t *testing.T) {
	b := ComputeMemoryBudget(512)
	if !b.LowMemoryMode {
		t.Fatalf("expected LowMemoryMode=true for 512MB host")
	}
	if b.TotalMB != 512 {
		t.Fatalf("TotalMB = %d, want 512", b.TotalMB)
	}
	if b.ReservedTotalMB != b.ReservedOSMB+b.ReservedPanelAgentMB {
		t.Fatalf("ReservedTotalMB mismatch: %d != %d + %d", b.ReservedTotalMB, b.ReservedOSMB, b.ReservedPanelAgentMB)
	}
	if b.ReservedTotalMB+b.AvailableAppsMB != b.TotalMB {
		t.Fatalf("reserved + available != total: %d + %d != %d", b.ReservedTotalMB, b.AvailableAppsMB, b.TotalMB)
	}
	sumApps := b.PHPFPMBudgetMB + b.MariaDBBudgetMB + b.RedisBudgetMB + b.HeadroomMB
	if sumApps != b.AvailableAppsMB {
		t.Fatalf("service budgets + headroom (%d) != AvailableAppsMB (%d)", sumApps, b.AvailableAppsMB)
	}
	if b.PHPFPMBudgetMB == 0 || b.MariaDBBudgetMB == 0 || b.RedisBudgetMB == 0 {
		t.Fatalf("expected non-zero budgets on 512MB host: %+v", b)
	}
}

func TestPreviewMakesNoChanges(t *testing.T) {
	stateDir := t.TempDir()
	cfg := config.Config{StateDir: stateDir}
	cfgOps := configops.New(cfg, nil)
	svc := New(cfg, cfgOps, nil)

	svc.SetProbeFunc(func(context.Context) HostSnapshot {
		return HostSnapshot{
			TotalRAMMB:              2048,
			CPUCores:                2,
			PHPInstalled:            true,
			PHPFPMMaxChildren:       2,
			OPcacheEnabled:          false,
			NginxInstalled:          true,
			MariaDBInstalled:        true,
			MariaDBBufferPoolMB:     64,
			RedisInstalled:          true,
			Swappiness:              10,
			UnusedServicesSupported: true,
			UnusedServices:          []string{"cups"},
		}
	})

	applyCalled := false
	svc.SetApplyFunc(func(context.Context, OptimizationItem) ([]byte, error) {
		applyCalled = true
		return []byte("changed"), nil
	})

	res, err := svc.Apply(context.Background(), "php_opcache", true)
	if err != nil {
		t.Fatalf("Apply preview failed: %v", err)
	}
	if !res.PreviewOnly || res.Applied {
		t.Fatalf("expected PreviewOnly=true and Applied=false, got %+v", res)
	}
	if res.PreviewDiff == "" {
		t.Fatalf("expected non-empty PreviewDiff")
	}
	if applyCalled {
		t.Fatalf("applyFn must not be called when previewOnly=true")
	}
	revs, err := cfgOps.ListRevisions(10)
	if err != nil {
		t.Fatalf("ListRevisions failed: %v", err)
	}
	if len(revs) != 0 {
		t.Fatalf("expected 0 configops revisions on preview, got %d", len(revs))
	}
}

func TestHealthyVsTriggeredAnalysis(t *testing.T) {
	cfg := config.Config{StateDir: t.TempDir()}

	t.Run("healthy host", func(t *testing.T) {
		svc := New(cfg, nil, nil)
		budget := ComputeMemoryBudget(4096)
		targetWorkers := int(maxUint64(2, budget.PHPFPMBudgetMB/40))

		svc.SetProbeFunc(func(context.Context) HostSnapshot {
			return HostSnapshot{
				TotalRAMMB:              4096,
				CPUCores:                4,
				PHPInstalled:            true,
				PHPFPMMaxChildren:       targetWorkers,
				OPcacheEnabled:          true,
				OPcacheMemoryMB:         256,
				NginxInstalled:          true,
				NginxGzipEnabled:        true,
				NginxCacheSafe:          true,
				MariaDBInstalled:        true,
				MariaDBBufferPoolMB:     budget.MariaDBBudgetMB,
				MariaDBSlowQueryLog:     true,
				RedisInstalled:          true,
				RedisMaxMemoryMB:        budget.RedisBudgetMB,
				SwapTotalMB:             2048,
				ZramEnabled:             true,
				ZramSizeMB:              1024,
				Swappiness:              80,
				LogrotateConfigured:     true,
				UnusedServicesSupported: true,
				UnusedServices:          nil,
			}
		})

		rep, err := svc.Analyze(context.Background())
		if err != nil {
			t.Fatalf("Analyze failed: %v", err)
		}
		if rep.Summary.Recommended != 0 || rep.Summary.Unsupported != 0 {
			t.Fatalf("expected all optimal on healthy host, got summary=%+v", rep.Summary)
		}
		if rep.Summary.Optimal != rep.Summary.Total || rep.Summary.Total < 8 {
			t.Fatalf("unexpected healthy summary: %+v", rep.Summary)
		}
	})

	t.Run("triggered and unsupported host", func(t *testing.T) {
		svc := New(cfg, nil, nil)
		svc.SetProbeFunc(func(context.Context) HostSnapshot {
			return HostSnapshot{
				TotalRAMMB:              512,
				CPUCores:                1,
				PHPInstalled:            true,
				PHPFPMMaxChildren:       25, // oversized for 512MB
				OPcacheEnabled:          false,
				NginxInstalled:          true,
				NginxGzipEnabled:        false,
				NginxCacheSafe:          false,
				MariaDBInstalled:        false, // unsupported
				RedisInstalled:          false, // unsupported
				SwapTotalMB:             0,
				ZramEnabled:             false,
				Swappiness:              10,
				LogrotateConfigured:     false,
				LargeLogFiles:           []string{"/var/log/nginx/access.log (640MB)"},
				UnusedServicesSupported: true,
				UnusedServices:          []string{"avahi-daemon"},
			}
		})

		rep, err := svc.Analyze(context.Background())
		if err != nil {
			t.Fatalf("Analyze failed: %v", err)
		}
		if !rep.MemoryBudget.LowMemoryMode {
			t.Fatalf("expected LowMemoryMode=true")
		}
		if rep.Summary.Recommended < 5 {
			t.Fatalf("expected multiple recommended items, got %+v", rep.Summary)
		}
		if rep.Summary.Unsupported != 2 {
			t.Fatalf("expected 2 unsupported items (mariadb, redis), got %d", rep.Summary.Unsupported)
		}

		// Applying unsupported item must fail
		if _, err := svc.Apply(context.Background(), "redis_maxmemory", false); err == nil {
			t.Fatalf("expected error when applying unsupported optimization")
		}
	})
}

func TestApplyRecordsConfigOpsRevision(t *testing.T) {
	stateDir := t.TempDir()
	cfg := config.Config{StateDir: stateDir, DryRun: true}
	cfgOps := configops.New(cfg, nil)
	svc := New(cfg, cfgOps, nil)

	res, err := svc.Apply(context.Background(), "nginx_gzip_cache", false)
	if err != nil {
		t.Fatalf("Apply failed: %v", err)
	}
	if !res.Applied || res.RevisionID == "" {
		t.Fatalf("expected Applied=true and non-empty RevisionID, got %+v", res)
	}
	revs, err := cfgOps.ListRevisions(10)
	if err != nil {
		t.Fatalf("ListRevisions failed: %v", err)
	}
	if len(revs) != 1 || revs[0].Resource != "optimization/nginx_gzip_cache" {
		t.Fatalf("unexpected revisions: %+v", revs)
	}
}

func TestApplyRequiresExplicitValidID(t *testing.T) {
	svc := New(config.Config{StateDir: t.TempDir(), DryRun: true}, nil, nil)
	if _, err := svc.Apply(context.Background(), "", true); err == nil {
		t.Fatalf("expected error for empty id")
	}
	if _, err := svc.Apply(context.Background(), "nonexistent_item", true); err == nil {
		t.Fatalf("expected error for unknown id")
	}
}
