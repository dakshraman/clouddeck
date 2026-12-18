package workers

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/safeexec"
	"clouddeck/agent/internal/sites"
)

const (
	// AttributionIsolated indicates the site has dedicated systemd units whose
	// resource usage can be attributed and capped independently.
	AttributionIsolated = "isolated"
	// AttributionSharedPool indicates the site shares system-wide services
	// (e.g. shared nginx or PHP-FPM pool) that are protected from per-site caps.
	AttributionSharedPool = "shared_pool"

	minMemoryLimitMB   = 64
	maxMemoryLimitMB   = 1048576 // 1 TiB
	minCPUQuotaPercent = 1
	maxCPUQuotaPercent = 6400

	limitsDropInName = "99-clouddeck-limits.conf"
)

// protectedExactUnits lists control-plane and shared system services that must
// never be capped by per-application resource limits.
var protectedExactUnits = map[string]bool{
	"clouddeck-agent.service":  true,
	"clouddeck-panel.service":  true,
	"nginx.service":            true,
	"mysql.service":            true,
	"mariadb.service":          true,
	"postgresql.service":       true,
	"redis.service":            true,
	"redis-server.service":     true,
	"valkey.service":           true,
	"caddy.service":            true,
	"apache2.service":          true,
	"httpd.service":            true,
	"docker.service":           true,
	"containerd.service":       true,
	"sshd.service":             true,
	"ssh.service":              true,
	"dbus.service":             true,
	"systemd-journald.service": true,
	"systemd-udevd.service":    true,
}

// AppResourceLimits describes the effective cgroup resource limits and
// capability/attribution metadata for a site.
type AppResourceLimits struct {
	Domain            string   `json:"domain"`
	MemoryHighMB      int      `json:"memoryHighMB"`
	MemoryMaxMB       int      `json:"memoryMaxMB"`
	CPUQuotaPercent   int      `json:"cpuQuotaPercent"`
	Supported         bool     `json:"supported"`
	UnsupportedReason string   `json:"unsupportedReason,omitempty"`
	Active            bool     `json:"active"`
	AttributionMode   string   `json:"attributionMode"`
	TargetUnits       []string `json:"targetUnits,omitempty"`
	ProtectedUnits    []string `json:"protectedUnits,omitempty"`
	CanRollback       bool     `json:"canRollback"`
	UpdatedAt         string   `json:"updatedAt,omitempty"`
}

// LimitsRequest specifies desired per-application resource limits.
// Zero values leave the corresponding cgroup property unset.
type LimitsRequest struct {
	MemoryHighMB    int `json:"memoryHighMB"`
	MemoryMaxMB     int `json:"memoryMaxMB"`
	CPUQuotaPercent int `json:"cpuQuotaPercent"`
}

// LimitsPreview shows the non-mutating diff before applying resource limits.
type LimitsPreview struct {
	Domain            string            `json:"domain"`
	Current           AppResourceLimits `json:"current"`
	Proposed          AppResourceLimits `json:"proposed"`
	TargetUnits       []string          `json:"targetUnits"`
	ProtectedUnits    []string          `json:"protectedUnits"`
	Changes           []string          `json:"changes"`
	Supported         bool              `json:"supported"`
	UnsupportedReason string            `json:"unsupportedReason,omitempty"`
	AttributionMode   string            `json:"attributionMode"`
	CanApply          bool              `json:"canApply"`
}

// LimitsCapability reports host cgroup v2 and systemd tooling readiness.
type LimitsCapability struct {
	Supported         bool   `json:"supported"`
	UnsupportedReason string `json:"unsupportedReason,omitempty"`
	CgroupV2          bool   `json:"cgroupV2"`
	Systemctl         bool   `json:"systemctl"`
	SystemdRun        bool   `json:"systemdRun"`
}

type limitsRecord struct {
	Current     AppResourceLimits  `json:"current"`
	Previous    *AppResourceLimits `json:"previous,omitempty"`
	HasPrevious bool               `json:"hasPrevious"`
}

// IsProtectedUnit reports whether unit is a panel, agent, or shared system
// service that must never be capped by per-application limits.
func IsProtectedUnit(unit string) bool {
	u := strings.ToLower(strings.TrimSpace(unit))
	if u == "" {
		return false
	}
	if !strings.HasSuffix(u, ".service") {
		u += ".service"
	}
	if protectedExactUnits[u] {
		return true
	}
	if strings.HasPrefix(u, "clouddeck-agent") || strings.HasPrefix(u, "clouddeck-panel") {
		return true
	}
	if strings.HasPrefix(u, "php") && strings.Contains(u, "-fpm") {
		return true
	}
	if strings.HasPrefix(u, "systemd-") {
		return true
	}
	return false
}

var limitsCapabilityProbe func() LimitsCapability

// CheckLimitsCapability inspects host cgroup v2 and systemd availability.
// In DryRun mode, it defaults to supported unless overridden in tests.
func (m *Manager) CheckLimitsCapability() LimitsCapability {
	if limitsCapabilityProbe != nil {
		return limitsCapabilityProbe()
	}
	if m.cfg.DryRun {
		return LimitsCapability{
			Supported:  true,
			CgroupV2:   true,
			Systemctl:  true,
			SystemdRun: true,
		}
	}
	return probeHostLimitsCapability("/sys/fs/cgroup/cgroup.controllers", exec.LookPath)
}

func probeHostLimitsCapability(cgroupControllersPath string, lookPath func(string) (string, error)) LimitsCapability {
	cap := LimitsCapability{}
	if _, err := os.Stat(cgroupControllersPath); err == nil {
		cap.CgroupV2 = true
	}
	if _, err := lookPath("systemctl"); err == nil {
		cap.Systemctl = true
	}
	if _, err := lookPath("systemd-run"); err == nil {
		cap.SystemdRun = true
	}

	var missing []string
	if !cap.CgroupV2 {
		missing = append(missing, "cgroups v2")
	}
	if !cap.Systemctl {
		missing = append(missing, "systemctl")
	}
	if !cap.SystemdRun {
		missing = append(missing, "systemd-run")
	}
	if len(missing) == 0 {
		cap.Supported = true
		return cap
	}
	cap.Supported = false
	cap.UnsupportedReason = "host lacks required resource-control capabilities: " + strings.Join(missing, ", ")
	return cap
}

func (m *Manager) limitsStatePath(domain string) string {
	base := strings.TrimSpace(m.cfg.StateDir)
	if base == "" {
		base = "./data"
	}
	return filepath.Join(base, "limits", SanitizeDomain(domain)+".json")
}

func (m *Manager) discoverSiteUnits(domain string) (targetUnits []string, protectedUnits []string) {
	protectedSet := map[string]bool{
		"clouddeck-agent.service": true,
		"clouddeck-panel.service": true,
		"nginx.service":           true,
	}

	entries, err := os.ReadDir(m.unitDir())
	if err != nil {
		return nil, sortedMapKeys(protectedSet)
	}

	sanitized := SanitizeDomain(domain)
	workerPrefix := fmt.Sprintf("clouddeck-worker-%s-", sanitized)
	appPrefixRaw := fmt.Sprintf("clouddeck-app-%s-", domain)
	appPrefixSanitized := fmt.Sprintf("clouddeck-app-%s-", sanitized)

	targetSet := make(map[string]bool)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasSuffix(name, ".service") {
			continue
		}
		if IsProtectedUnit(name) {
			protectedSet[name] = true
			continue
		}
		if strings.HasPrefix(name, workerPrefix) ||
			strings.HasPrefix(name, appPrefixRaw) ||
			strings.HasPrefix(name, appPrefixSanitized) {
			targetSet[name] = true
		}
	}
	return sortedMapKeys(targetSet), sortedMapKeys(protectedSet)
}

func sortedMapKeys(m map[string]bool) []string {
	if len(m) == 0 {
		return nil
	}
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func validateLimitsRequest(req LimitsRequest) error {
	if req.MemoryHighMB < 0 || (req.MemoryHighMB > 0 && (req.MemoryHighMB < minMemoryLimitMB || req.MemoryHighMB > maxMemoryLimitMB)) {
		return apierr.BadRequest("invalid_memory_high", fmt.Sprintf("memoryHighMB must be 0 or between %d and %d", minMemoryLimitMB, maxMemoryLimitMB))
	}
	if req.MemoryMaxMB < 0 || (req.MemoryMaxMB > 0 && (req.MemoryMaxMB < minMemoryLimitMB || req.MemoryMaxMB > maxMemoryLimitMB)) {
		return apierr.BadRequest("invalid_memory_max", fmt.Sprintf("memoryMaxMB must be 0 or between %d and %d", minMemoryLimitMB, maxMemoryLimitMB))
	}
	if req.MemoryHighMB > 0 && req.MemoryMaxMB > 0 && req.MemoryHighMB > req.MemoryMaxMB {
		return apierr.BadRequest("invalid_memory_bounds", "memoryHighMB cannot exceed memoryMaxMB")
	}
	if req.CPUQuotaPercent < 0 || (req.CPUQuotaPercent > 0 && (req.CPUQuotaPercent < minCPUQuotaPercent || req.CPUQuotaPercent > maxCPUQuotaPercent)) {
		return apierr.BadRequest("invalid_cpu_quota", fmt.Sprintf("cpuQuotaPercent must be 0 or between %d and %d", minCPUQuotaPercent, maxCPUQuotaPercent))
	}
	if req.MemoryHighMB == 0 && req.MemoryMaxMB == 0 && req.CPUQuotaPercent == 0 {
		return apierr.BadRequest("empty_limits", "at least one limit (memoryHighMB, memoryMaxMB, or cpuQuotaPercent) must be set")
	}
	return nil
}

func (m *Manager) loadLimitsRecord(domain string) (limitsRecord, bool, error) {
	path := m.limitsStatePath(domain)
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return limitsRecord{}, false, nil
		}
		return limitsRecord{}, false, apierr.Internal(fmt.Sprintf("read limits state: %v", err))
	}
	var rec limitsRecord
	if err := json.Unmarshal(raw, &rec); err != nil {
		return limitsRecord{}, false, apierr.Internal(fmt.Sprintf("parse limits state: %v", err))
	}
	return rec, true, nil
}

func (m *Manager) saveLimitsRecord(domain string, rec limitsRecord) error {
	path := m.limitsStatePath(domain)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return apierr.Internal(fmt.Sprintf("create limits state dir: %v", err))
	}
	data, err := json.MarshalIndent(rec, "", "  ")
	if err != nil {
		return apierr.Internal(fmt.Sprintf("encode limits state: %v", err))
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return apierr.Internal(fmt.Sprintf("write limits state: %v", err))
	}
	return nil
}

// GetLimits returns the current resource limits, capability status, and
// attribution mode for the given domain.
func (m *Manager) GetLimits(rawDomain string) (AppResourceLimits, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return AppResourceLimits{}, err
	}

	cap := m.CheckLimitsCapability()
	targetUnits, protectedUnits := m.discoverSiteUnits(domain)
	attribution := AttributionSharedPool
	if len(targetUnits) > 0 {
		attribution = AttributionIsolated
	}

	out := AppResourceLimits{
		Domain:            domain,
		Supported:         cap.Supported,
		UnsupportedReason: cap.UnsupportedReason,
		AttributionMode:   attribution,
		TargetUnits:       targetUnits,
		ProtectedUnits:    protectedUnits,
	}

	rec, ok, err := m.loadLimitsRecord(domain)
	if err != nil {
		return AppResourceLimits{}, err
	}
	if ok {
		out.MemoryHighMB = rec.Current.MemoryHighMB
		out.MemoryMaxMB = rec.Current.MemoryMaxMB
		out.CPUQuotaPercent = rec.Current.CPUQuotaPercent
		out.Active = rec.Current.Active
		out.CanRollback = rec.HasPrevious || rec.Current.Active
		out.UpdatedAt = rec.Current.UpdatedAt
	}
	return out, nil
}

// PreviewLimits computes the proposed resource limit changes without mutating
// systemd units or persisted state.
func (m *Manager) PreviewLimits(rawDomain string, req LimitsRequest) (LimitsPreview, error) {
	if err := validateLimitsRequest(req); err != nil {
		return LimitsPreview{}, err
	}
	current, err := m.GetLimits(rawDomain)
	if err != nil {
		return LimitsPreview{}, err
	}

	proposed := current
	proposed.MemoryHighMB = req.MemoryHighMB
	proposed.MemoryMaxMB = req.MemoryMaxMB
	proposed.CPUQuotaPercent = req.CPUQuotaPercent
	proposed.Active = current.Supported && len(current.TargetUnits) > 0

	changes := buildLimitChanges(current, proposed)
	canApply := current.Supported && len(current.TargetUnits) > 0
	if !current.Supported {
		changes = append(changes, "Blocked: "+current.UnsupportedReason)
	} else if len(current.TargetUnits) == 0 {
		changes = append(changes, "Blocked: site uses shared pool; panel, agent, and shared services are protected")
	}

	return LimitsPreview{
		Domain:            current.Domain,
		Current:           current,
		Proposed:          proposed,
		TargetUnits:       current.TargetUnits,
		ProtectedUnits:    current.ProtectedUnits,
		Changes:           changes,
		Supported:         current.Supported,
		UnsupportedReason: current.UnsupportedReason,
		AttributionMode:   current.AttributionMode,
		CanApply:          canApply,
	}, nil
}

// ApplyLimits writes systemd cgroup drop-in overrides for the site's isolated
// units and applies them live, saving the previous state for rollback.
func (m *Manager) ApplyLimits(ctx context.Context, rawDomain string, req LimitsRequest) (AppResourceLimits, error) {
	if err := validateLimitsRequest(req); err != nil {
		return AppResourceLimits{}, err
	}
	current, err := m.GetLimits(rawDomain)
	if err != nil {
		return AppResourceLimits{}, err
	}
	if !current.Supported {
		return AppResourceLimits{}, apierr.New(422, "limits_unsupported", current.UnsupportedReason)
	}
	if len(current.TargetUnits) == 0 {
		return AppResourceLimits{}, apierr.Conflict("shared_pool_protected", "site runs on a shared pool; panel, agent, and shared system services are protected from per-site limits")
	}

	if err := m.applyUnitsLimits(ctx, current.TargetUnits, req); err != nil {
		return AppResourceLimits{}, err
	}

	prevCopy := current
	next := current
	next.MemoryHighMB = req.MemoryHighMB
	next.MemoryMaxMB = req.MemoryMaxMB
	next.CPUQuotaPercent = req.CPUQuotaPercent
	next.Active = true
	next.CanRollback = true
	next.UpdatedAt = time.Now().UTC().Format(time.RFC3339)

	rec := limitsRecord{
		Current:     next,
		Previous:    &prevCopy,
		HasPrevious: true,
	}
	if err := m.saveLimitsRecord(current.Domain, rec); err != nil {
		return AppResourceLimits{}, err
	}

	m.recordAudit("limits.apply", current.Domain, fmt.Sprintf("memHigh=%dMB memMax=%dMB cpu=%d%% units=%d", req.MemoryHighMB, req.MemoryMaxMB, req.CPUQuotaPercent, len(current.TargetUnits)))
	return next, nil
}

// RollbackLimits restores the previous resource limits (or removes the
// clouddeck drop-in overrides if none were previously active).
func (m *Manager) RollbackLimits(ctx context.Context, rawDomain string) (AppResourceLimits, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return AppResourceLimits{}, err
	}
	current, err := m.GetLimits(domain)
	if err != nil {
		return AppResourceLimits{}, err
	}
	if !current.Supported {
		return AppResourceLimits{}, apierr.New(422, "limits_unsupported", current.UnsupportedReason)
	}

	rec, ok, err := m.loadLimitsRecord(domain)
	if err != nil {
		return AppResourceLimits{}, err
	}
	if !ok || (!rec.Current.Active && !rec.HasPrevious) {
		return AppResourceLimits{}, apierr.NotFound("limits_not_active", fmt.Sprintf("no active or previous resource limits found for %s", domain))
	}

	var restored AppResourceLimits
	if rec.HasPrevious && rec.Previous != nil && rec.Previous.Active {
		prevReq := LimitsRequest{
			MemoryHighMB:    rec.Previous.MemoryHighMB,
			MemoryMaxMB:     rec.Previous.MemoryMaxMB,
			CPUQuotaPercent: rec.Previous.CPUQuotaPercent,
		}
		if len(current.TargetUnits) > 0 {
			if err := m.applyUnitsLimits(ctx, current.TargetUnits, prevReq); err != nil {
				return AppResourceLimits{}, err
			}
		}
		restored = current
		restored.MemoryHighMB = prevReq.MemoryHighMB
		restored.MemoryMaxMB = prevReq.MemoryMaxMB
		restored.CPUQuotaPercent = prevReq.CPUQuotaPercent
		restored.Active = true
		restored.CanRollback = true
		restored.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	} else {
		if err := m.clearUnitsLimits(ctx, current.TargetUnits); err != nil {
			return AppResourceLimits{}, err
		}
		restored = current
		restored.MemoryHighMB = 0
		restored.MemoryMaxMB = 0
		restored.CPUQuotaPercent = 0
		restored.Active = false
		restored.CanRollback = false
		restored.UpdatedAt = time.Now().UTC().Format(time.RFC3339)
	}

	nextRec := limitsRecord{
		Current:     restored,
		Previous:    nil,
		HasPrevious: false,
	}
	if err := m.saveLimitsRecord(domain, nextRec); err != nil {
		return AppResourceLimits{}, err
	}

	m.recordAudit("limits.rollback", domain, fmt.Sprintf("active=%v memHigh=%dMB memMax=%dMB cpu=%d%%", restored.Active, restored.MemoryHighMB, restored.MemoryMaxMB, restored.CPUQuotaPercent))
	return restored, nil
}

func (m *Manager) applyUnitsLimits(ctx context.Context, units []string, req LimitsRequest) error {
	content := renderLimitsDropIn(req)
	props := buildSystemdSetProperties(req)

	for _, unit := range units {
		if IsProtectedUnit(unit) {
			return apierr.Conflict("protected_unit", fmt.Sprintf("refusing to apply limits to protected unit %q", unit))
		}
		dropInDir := filepath.Join(m.unitDir(), unit+".d")
		if err := os.MkdirAll(dropInDir, 0o755); err != nil {
			return apierr.Internal(fmt.Sprintf("create drop-in dir for %s: %v", unit, err))
		}
		dropInPath := filepath.Join(dropInDir, limitsDropInName)
		if err := os.WriteFile(dropInPath, []byte(content), 0o644); err != nil {
			return apierr.Internal(fmt.Sprintf("write drop-in for %s: %v", unit, err))
		}
	}

	if err := safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "daemon-reload"); err != nil {
		return apierr.Internal(fmt.Sprintf("systemd daemon-reload: %v", err))
	}

	for _, unit := range units {
		args := append([]string{"set-property", unit}, props...)
		if err := safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", args...); err != nil {
			return apierr.Internal(fmt.Sprintf("systemd set-property %s: %v", unit, err))
		}
	}
	return nil
}

func (m *Manager) clearUnitsLimits(ctx context.Context, units []string) error {
	for _, unit := range units {
		if IsProtectedUnit(unit) {
			continue
		}
		dropInPath := filepath.Join(m.unitDir(), unit+".d", limitsDropInName)
		if err := os.Remove(dropInPath); err != nil && !os.IsNotExist(err) {
			return apierr.Internal(fmt.Sprintf("remove drop-in for %s: %v", unit, err))
		}
	}

	if len(units) > 0 {
		if err := safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "daemon-reload"); err != nil {
			return apierr.Internal(fmt.Sprintf("systemd daemon-reload: %v", err))
		}
		for _, unit := range units {
			if IsProtectedUnit(unit) {
				continue
			}
			if err := safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "set-property", unit, "MemoryHigh=infinity", "MemoryMax=infinity", "CPUQuota="); err != nil {
				return apierr.Internal(fmt.Sprintf("systemd reset properties %s: %v", unit, err))
			}
		}
	}
	return nil
}

func renderLimitsDropIn(req LimitsRequest) string {
	var b strings.Builder
	b.WriteString("# managed-by: clouddeck-limits\n")
	b.WriteString("[Service]\n")
	b.WriteString("MemoryAccounting=true\n")
	b.WriteString("CPUAccounting=true\n")
	if req.MemoryHighMB > 0 {
		b.WriteString("MemoryHigh=" + strconv.Itoa(req.MemoryHighMB) + "M\n")
	}
	if req.MemoryMaxMB > 0 {
		b.WriteString("MemoryMax=" + strconv.Itoa(req.MemoryMaxMB) + "M\n")
	}
	if req.CPUQuotaPercent > 0 {
		b.WriteString("CPUQuota=" + strconv.Itoa(req.CPUQuotaPercent) + "%\n")
	}
	return b.String()
}

func buildSystemdSetProperties(req LimitsRequest) []string {
	var props []string
	if req.MemoryHighMB > 0 {
		props = append(props, "MemoryHigh="+strconv.Itoa(req.MemoryHighMB)+"M")
	} else {
		props = append(props, "MemoryHigh=infinity")
	}
	if req.MemoryMaxMB > 0 {
		props = append(props, "MemoryMax="+strconv.Itoa(req.MemoryMaxMB)+"M")
	} else {
		props = append(props, "MemoryMax=infinity")
	}
	if req.CPUQuotaPercent > 0 {
		props = append(props, "CPUQuota="+strconv.Itoa(req.CPUQuotaPercent)+"%")
	} else {
		props = append(props, "CPUQuota=")
	}
	return props
}

func buildLimitChanges(cur, prop AppResourceLimits) []string {
	fmtVal := func(v int, unit string) string {
		if v <= 0 {
			return "unset"
		}
		return fmt.Sprintf("%d%s", v, unit)
	}
	var changes []string
	if cur.MemoryHighMB != prop.MemoryHighMB {
		changes = append(changes, fmt.Sprintf("MemoryHigh: %s -> %s", fmtVal(cur.MemoryHighMB, " MB"), fmtVal(prop.MemoryHighMB, " MB")))
	}
	if cur.MemoryMaxMB != prop.MemoryMaxMB {
		changes = append(changes, fmt.Sprintf("MemoryMax: %s -> %s", fmtVal(cur.MemoryMaxMB, " MB"), fmtVal(prop.MemoryMaxMB, " MB")))
	}
	if cur.CPUQuotaPercent != prop.CPUQuotaPercent {
		changes = append(changes, fmt.Sprintf("CPUQuota: %s -> %s", fmtVal(cur.CPUQuotaPercent, "%"), fmtVal(prop.CPUQuotaPercent, "%")))
	}
	if len(changes) == 0 {
		changes = append(changes, "No limit value changes")
	}
	return changes
}
