package alerts

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/audit"
)

const (
	defaultRecoveryMaxRetries  = 3
	defaultRecoveryCooldownSec = 300
)

var allowedRecoveryServices = map[string]bool{
	"nginx":        true,
	"mariadb":      true,
	"postgresql":   true,
	"redis-server": true,
}

// HealthScoreComponent represents a single weighted dimension of server health.
type HealthScoreComponent struct {
	Name         string `json:"name"`
	Weight       int    `json:"weight"`
	Score        int    `json:"score"`
	Status       string `json:"status"` // "healthy" | "warning" | "critical" | "unknown"
	Finding      string `json:"finding"`
	ResourceHref string `json:"resourceHref"`
	MissingData  bool   `json:"missingData"`
}

// HealthScoreReport summarizes an explainable 0-100 health score and recovery state.
type HealthScoreReport struct {
	Score             int                    `json:"score"`
	Grade             string                 `json:"grade"`
	Status            string                 `json:"status"` // "healthy" | "degraded" | "critical"
	Timestamp         time.Time              `json:"timestamp"`
	CoveragePercent   float64                `json:"coveragePercent"`
	MissingDataCount  int                    `json:"missingDataCount"`
	MaintenanceActive bool                   `json:"maintenanceActive"`
	Components        []HealthScoreComponent `json:"components"`
	RecoveryPolicies  []RecoveryPolicy       `json:"recoveryPolicies"`
}

// RecoveryPolicy configures opt-in automatic recovery for a single service.
type RecoveryPolicy struct {
	Service              string     `json:"service"`
	Enabled              bool       `json:"enabled"`
	MaxRetries           int        `json:"maxRetries"`
	CooldownSec          int        `json:"cooldownSec"`
	RetryCount           int        `json:"retryCount"`
	Halted               bool       `json:"halted"`
	IntentionallyStopped bool       `json:"intentionallyStopped,omitempty"`
	LastAttemptAt        *time.Time `json:"lastAttemptAt,omitempty"`
	LastResult           string     `json:"lastResult,omitempty"`
	UpdatedAt            time.Time  `json:"updatedAt"`
}

// RecoveryPolicyUpdate carries caller updates for a service recovery policy.
type RecoveryPolicyUpdate struct {
	Service              string `json:"service"`
	Enabled              bool   `json:"enabled"`
	MaxRetries           int    `json:"maxRetries"`
	CooldownSec          int    `json:"cooldownSec"`
	IntentionallyStopped *bool  `json:"intentionallyStopped,omitempty"`
	ResetHalt            bool   `json:"resetHalt,omitempty"`
}

// RecoveryAttemptResult describes the outcome of a single recovery evaluation.
type RecoveryAttemptResult struct {
	Service    string         `json:"service"`
	Attempted  bool           `json:"attempted"`
	Succeeded  bool           `json:"succeeded"`
	Suppressed bool           `json:"suppressed"`
	Halted     bool           `json:"halted"`
	Reason     string         `json:"reason"`
	Policy     RecoveryPolicy `json:"policy"`
}

// HealthScoreInput provides telemetry inputs for deterministic health scoring.
type HealthScoreInput struct {
	Timestamp         time.Time
	MaintenanceActive bool
	Load1             float64
	CPUCores          int
	LoadMissing       bool
	MemoryPercent     float64
	SwapPercent       float64
	MemoryMissing     bool
	DiskPercent       float64
	DiskMissing       bool
	ServicesTotal     int
	ServicesActive    int
	InactiveServices  []string
	ServicesMissing   bool
	SSLCertsChecked   int
	SSLExpiringSoon   int
	SSLExpired        int
	SSLMissing        bool
}

type recoveryStore struct {
	mu       sync.Mutex
	filePath string
	policies map[string]RecoveryPolicy
	nowFn    func() time.Time
}

var (
	recoveryStoresMu sync.Mutex
	recoveryStores   = make(map[*Service]*recoveryStore)
)

func (s *Service) getRecoveryStore() *recoveryStore {
	recoveryStoresMu.Lock()
	defer recoveryStoresMu.Unlock()
	if st, ok := recoveryStores[s]; ok {
		return st
	}
	baseDir := s.cfg.StateDir
	if baseDir == "" {
		baseDir = "data"
	}
	st := &recoveryStore{
		filePath: filepath.Join(baseDir, "recovery_policies.json"),
		policies: defaultRecoveryPolicies(s.nowFn()),
		nowFn:    s.nowFn,
	}
	st.load()
	recoveryStores[s] = st
	return st
}

func defaultRecoveryPolicies(now time.Time) map[string]RecoveryPolicy {
	out := make(map[string]RecoveryPolicy, len(coreServices))
	for _, svc := range coreServices {
		out[svc] = RecoveryPolicy{
			Service:     svc,
			Enabled:     false, // Opt-in by default
			MaxRetries:  defaultRecoveryMaxRetries,
			CooldownSec: defaultRecoveryCooldownSec,
			UpdatedAt:   now,
		}
	}
	return out
}

func (st *recoveryStore) load() {
	data, err := os.ReadFile(st.filePath)
	if err != nil {
		return
	}
	var list []RecoveryPolicy
	if err := json.Unmarshal(data, &list); err != nil {
		return
	}
	for _, p := range list {
		if p.Service == "" {
			continue
		}
		if p.MaxRetries <= 0 {
			p.MaxRetries = defaultRecoveryMaxRetries
		}
		if p.CooldownSec <= 0 {
			p.CooldownSec = defaultRecoveryCooldownSec
		}
		st.policies[p.Service] = p
	}
}

func (st *recoveryStore) saveLocked() error {
	if err := os.MkdirAll(filepath.Dir(st.filePath), 0o755); err != nil {
		return err
	}
	list := st.listLocked()
	data, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(st.filePath, data, 0o644)
}

func (st *recoveryStore) listLocked() []RecoveryPolicy {
	keys := make([]string, 0, len(st.policies))
	for k := range st.policies {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([]RecoveryPolicy, 0, len(keys))
	for _, k := range keys {
		out = append(out, st.policies[k])
	}
	return out
}

// ComputeHealthScoreFromInput calculates an explainable weighted HealthScoreReport from telemetry inputs.
func ComputeHealthScoreFromInput(in HealthScoreInput) HealthScoreReport {
	ts := in.Timestamp
	if ts.IsZero() {
		ts = time.Now()
	}

	components := []HealthScoreComponent{
		scoreCPUComponent(in),
		scoreMemoryComponent(in),
		scoreDiskComponent(in),
		scoreServicesComponent(in),
		scoreSSLComponent(in),
	}

	totalWeight := 0
	availableWeight := 0
	weightedSum := 0
	missingCount := 0

	for _, c := range components {
		totalWeight += c.Weight
		if c.MissingData {
			missingCount++
			continue
		}
		availableWeight += c.Weight
		weightedSum += c.Score * c.Weight
	}

	overallScore := 0
	coverage := 0.0
	if totalWeight > 0 {
		coverage = math.Round(float64(availableWeight)/float64(totalWeight)*1000) / 10
	}
	if availableWeight > 0 {
		overallScore = int(math.Round(float64(weightedSum) / float64(availableWeight)))
		overallScore = clampInt(overallScore, 0, 100)
	}

	grade := scoreToGrade(overallScore)
	status := "healthy"
	if overallScore < 55 {
		status = "critical"
	} else if overallScore < 80 {
		status = "degraded"
	}

	return HealthScoreReport{
		Score:             overallScore,
		Grade:             grade,
		Status:            status,
		Timestamp:         ts,
		CoveragePercent:   coverage,
		MissingDataCount:  missingCount,
		MaintenanceActive: in.MaintenanceActive,
		Components:        components,
		RecoveryPolicies:  []RecoveryPolicy{},
	}
}

func scoreCPUComponent(in HealthScoreInput) HealthScoreComponent {
	comp := HealthScoreComponent{
		Name:         "CPU & Load",
		Weight:       20,
		ResourceHref: "/monitoring?tab=resources",
	}
	if in.LoadMissing || in.CPUCores <= 0 {
		comp.MissingData = true
		comp.Status = "unknown"
		comp.Finding = "Load average or CPU core count unavailable."
		return comp
	}
	ratio := in.Load1 / float64(in.CPUCores)
	switch {
	case ratio <= 0.7:
		comp.Score = 100
		comp.Status = "healthy"
		comp.Finding = fmt.Sprintf("Load average %.2f across %d cores is healthy.", in.Load1, in.CPUCores)
	case ratio <= 1.0:
		comp.Score = 80
		comp.Status = "healthy"
		comp.Finding = fmt.Sprintf("Load average %.2f across %d cores is elevated but within capacity.", in.Load1, in.CPUCores)
	case ratio <= 1.5:
		comp.Score = 55
		comp.Status = "warning"
		comp.Finding = fmt.Sprintf("CPU saturation warning: load %.2f exceeds %d cores.", in.Load1, in.CPUCores)
	default:
		comp.Score = clampInt(int(math.Round(100-(ratio-0.5)*40)), 10, 40)
		comp.Status = "critical"
		comp.Finding = fmt.Sprintf("High CPU contention: load %.2f on %d cores.", in.Load1, in.CPUCores)
	}
	return comp
}

func scoreMemoryComponent(in HealthScoreInput) HealthScoreComponent {
	comp := HealthScoreComponent{
		Name:         "Memory & Swap",
		Weight:       25,
		ResourceHref: "/monitoring?tab=resources",
	}
	if in.MemoryMissing {
		comp.MissingData = true
		comp.Status = "unknown"
		comp.Finding = "Memory telemetry (/proc/meminfo) unavailable."
		return comp
	}
	switch {
	case in.MemoryPercent < 75 && in.SwapPercent < 50:
		comp.Score = 100
		comp.Status = "healthy"
		comp.Finding = fmt.Sprintf("Memory usage %.1f%% (swap %.1f%%) is healthy.", in.MemoryPercent, in.SwapPercent)
	case in.MemoryPercent < 90:
		comp.Score = 75
		comp.Status = "warning"
		comp.Finding = fmt.Sprintf("Memory usage is %.1f%% (swap %.1f%%). Review high-memory processes.", in.MemoryPercent, in.SwapPercent)
	case in.MemoryPercent < 95:
		comp.Score = 45
		comp.Status = "warning"
		comp.Finding = fmt.Sprintf("Memory pressure high at %.1f%%. Enable ZRAM or cap worker memory.", in.MemoryPercent)
	default:
		comp.Score = 15
		comp.Status = "critical"
		comp.Finding = fmt.Sprintf("Critical memory exhaustion risk: %.1f%% used.", in.MemoryPercent)
	}
	return comp
}

func scoreDiskComponent(in HealthScoreInput) HealthScoreComponent {
	comp := HealthScoreComponent{
		Name:         "Disk Capacity",
		Weight:       20,
		ResourceHref: "/monitoring?tab=resources",
	}
	if in.DiskMissing {
		comp.MissingData = true
		comp.Status = "unknown"
		comp.Finding = "Root filesystem disk usage unavailable."
		return comp
	}
	switch {
	case in.DiskPercent < 75:
		comp.Score = 100
		comp.Status = "healthy"
		comp.Finding = fmt.Sprintf("Root filesystem usage is %.1f%%.", in.DiskPercent)
	case in.DiskPercent <= 85:
		comp.Score = 75
		comp.Status = "warning"
		comp.Finding = fmt.Sprintf("Disk usage at %.1f%%. Plan log or backup pruning.", in.DiskPercent)
	case in.DiskPercent <= 95:
		comp.Score = 40
		comp.Status = "warning"
		comp.Finding = fmt.Sprintf("Root disk usage high at %.1f%% (threshold 85%%).", in.DiskPercent)
	default:
		comp.Score = 10
		comp.Status = "critical"
		comp.Finding = fmt.Sprintf("Critical disk space shortage: %.1f%% used on /.", in.DiskPercent)
	}
	return comp
}

func scoreServicesComponent(in HealthScoreInput) HealthScoreComponent {
	comp := HealthScoreComponent{
		Name:         "Core Services",
		Weight:       25,
		ResourceHref: "/monitoring?tab=services",
	}
	if in.ServicesMissing || in.ServicesTotal == 0 {
		comp.MissingData = true
		comp.Status = "unknown"
		comp.Finding = "No systemd service telemetry available."
		return comp
	}
	if len(in.InactiveServices) == 0 {
		comp.Score = 100
		comp.Status = "healthy"
		comp.Finding = fmt.Sprintf("All %d monitored core services are active.", in.ServicesTotal)
		return comp
	}
	ratio := float64(in.ServicesActive) / float64(in.ServicesTotal)
	comp.Score = clampInt(int(math.Round(ratio*100)), 0, 90)
	comp.Status = "critical"
	comp.Finding = fmt.Sprintf("Inactive core services: %s.", strings.Join(in.InactiveServices, ", "))
	return comp
}

func scoreSSLComponent(in HealthScoreInput) HealthScoreComponent {
	comp := HealthScoreComponent{
		Name:         "SSL Certificates",
		Weight:       10,
		ResourceHref: "/ssl",
	}
	if in.SSLMissing || in.SSLCertsChecked == 0 {
		comp.MissingData = true
		comp.Status = "unknown"
		comp.Finding = "No managed Let's Encrypt certificates found."
		return comp
	}
	if in.SSLExpired > 0 {
		comp.Score = 10
		comp.Status = "critical"
		comp.Finding = fmt.Sprintf("%d SSL certificate(s) expired; renew immediately.", in.SSLExpired)
		return comp
	}
	if in.SSLExpiringSoon > 0 {
		comp.Score = 60
		comp.Status = "warning"
		comp.Finding = fmt.Sprintf("%d SSL certificate(s) expiring within 14 days.", in.SSLExpiringSoon)
		return comp
	}
	comp.Score = 100
	comp.Status = "healthy"
	comp.Finding = fmt.Sprintf("All %d SSL certificate(s) valid beyond 14 days.", in.SSLCertsChecked)
	return comp
}

// ComputeHealthScore gathers live host telemetry and builds a HealthScoreReport.
func (s *Service) ComputeHealthScore(ctx context.Context, maintenanceActive bool) HealthScoreReport {
	now := s.nowFn()
	in := HealthScoreInput{
		Timestamp:         now,
		MaintenanceActive: maintenanceActive,
	}

	if diskPct, _, _, err := s.diskUsageFn(); err == nil {
		in.DiskPercent = math.Round(diskPct*10) / 10
	} else {
		in.DiskMissing = true
	}

	memPct, swapPct, memTotal, _ := s.readMemAndSwap()
	if memTotal > 0 {
		in.MemoryPercent = math.Round(memPct*10) / 10
		in.SwapPercent = math.Round(swapPct*10) / 10
	} else {
		in.MemoryMissing = true
	}

	load1, cores, loadErr := readLoadAndCores()
	if loadErr == nil && cores > 0 {
		in.Load1 = load1
		in.CPUCores = cores
	} else {
		in.LoadMissing = true
	}

	for _, svcName := range coreServices {
		installed, active := s.serviceActiveFn(ctx, svcName)
		if !installed {
			continue
		}
		in.ServicesTotal++
		if active {
			in.ServicesActive++
		} else {
			in.InactiveServices = append(in.InactiveServices, svcName)
		}
	}
	if in.ServicesTotal == 0 {
		in.ServicesMissing = true
	}

	sslFindings := s.checkSSLExpiry(now)
	matches, err := filepath.Glob(s.letsEncryptGlob)
	if err != nil || len(matches) == 0 {
		in.SSLMissing = true
	} else {
		in.SSLCertsChecked = len(matches)
		for _, f := range sslFindings {
			if days, ok := f.Metrics["daysLeft"].(int); ok && days <= 0 {
				in.SSLExpired++
			} else {
				in.SSLExpiringSoon++
			}
		}
	}

	report := ComputeHealthScoreFromInput(in)
	report.RecoveryPolicies = s.GetRecoveryPolicies()
	return report
}

// GetRecoveryPolicies returns a sorted snapshot of all service recovery policies.
func (s *Service) GetRecoveryPolicies() []RecoveryPolicy {
	st := s.getRecoveryStore()
	st.mu.Lock()
	defer st.mu.Unlock()
	return st.listLocked()
}

// UpdateRecoveryPolicy creates or updates the opt-in auto-recovery policy for an allowlisted service.
func (s *Service) UpdateRecoveryPolicy(ctx context.Context, upd RecoveryPolicyUpdate) (RecoveryPolicy, error) {
	svcName := strings.TrimSpace(upd.Service)
	if svcName == "" || !allowedRecoveryServices[svcName] {
		return RecoveryPolicy{}, fmt.Errorf("service %q is not allowlisted for automatic recovery", svcName)
	}

	st := s.getRecoveryStore()
	st.mu.Lock()
	defer st.mu.Unlock()

	cur, ok := st.policies[svcName]
	if !ok {
		cur = RecoveryPolicy{
			Service:     svcName,
			MaxRetries:  defaultRecoveryMaxRetries,
			CooldownSec: defaultRecoveryCooldownSec,
		}
	}
	cur.Enabled = upd.Enabled
	if upd.MaxRetries > 0 {
		cur.MaxRetries = upd.MaxRetries
	} else if cur.MaxRetries <= 0 {
		cur.MaxRetries = defaultRecoveryMaxRetries
	}
	if upd.CooldownSec > 0 {
		cur.CooldownSec = upd.CooldownSec
	} else if cur.CooldownSec <= 0 {
		cur.CooldownSec = defaultRecoveryCooldownSec
	}
	if upd.IntentionallyStopped != nil {
		cur.IntentionallyStopped = *upd.IntentionallyStopped
	}
	if upd.ResetHalt {
		cur.RetryCount = 0
		cur.Halted = false
		cur.LastResult = "reset"
	}
	cur.UpdatedAt = st.nowFn()
	st.policies[svcName] = cur

	if err := st.saveLocked(); err != nil {
		return RecoveryPolicy{}, err
	}
	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			Action: "alerts.recovery_policy.update",
			Params: map[string]any{
				"service":    svcName,
				"enabled":    cur.Enabled,
				"maxRetries": cur.MaxRetries,
				"resetHalt":  upd.ResetHalt,
			},
			Result: audit.ResultAccepted,
		})
	}
	return cur, nil
}

// EvaluateRecovery checks policy gates (opt-in, maintenance window, intentional stop,
// retry ceiling, cooldown) and invokes restartFn when safe to do so.
func (s *Service) EvaluateRecovery(
	ctx context.Context,
	service string,
	inMaintenance bool,
	intentionallyStopped bool,
	restartFn func(context.Context, string) error,
) RecoveryAttemptResult {
	svcName := strings.TrimSpace(service)
	st := s.getRecoveryStore()
	st.mu.Lock()
	defer st.mu.Unlock()

	policy, ok := st.policies[svcName]
	if !ok {
		return RecoveryAttemptResult{
			Service: svcName,
			Reason:  "service_not_allowlisted",
		}
	}

	now := st.nowFn()

	if !policy.Enabled {
		policy.LastResult = "disabled"
		st.policies[svcName] = policy
		return RecoveryAttemptResult{
			Service: svcName,
			Reason:  "recovery_disabled",
			Policy:  policy,
		}
	}

	if inMaintenance {
		policy.LastResult = "suppressed_maintenance"
		policy.UpdatedAt = now
		st.policies[svcName] = policy
		_ = st.saveLocked()
		return RecoveryAttemptResult{
			Service:    svcName,
			Suppressed: true,
			Reason:     "maintenance_window",
			Policy:     policy,
		}
	}

	if intentionallyStopped || policy.IntentionallyStopped {
		policy.LastResult = "suppressed_intentional_stop"
		policy.UpdatedAt = now
		st.policies[svcName] = policy
		_ = st.saveLocked()
		return RecoveryAttemptResult{
			Service:    svcName,
			Suppressed: true,
			Reason:     "intentional_stop",
			Policy:     policy,
		}
	}

	if policy.Halted || policy.RetryCount >= policy.MaxRetries {
		policy.Halted = true
		policy.LastResult = "halted_max_retries"
		policy.UpdatedAt = now
		st.policies[svcName] = policy
		_ = st.saveLocked()
		return RecoveryAttemptResult{
			Service: svcName,
			Halted:  true,
			Reason:  "max_retries_reached",
			Policy:  policy,
		}
	}

	cooldown := time.Duration(policy.CooldownSec) * time.Second
	if policy.LastAttemptAt != nil && cooldown > 0 && now.Sub(*policy.LastAttemptAt) < cooldown {
		policy.LastResult = "suppressed_cooldown"
		st.policies[svcName] = policy
		return RecoveryAttemptResult{
			Service:    svcName,
			Suppressed: true,
			Reason:     "cooldown_active",
			Policy:     policy,
		}
	}

	if restartFn == nil {
		restartFn = s.defaultRestartService
	}

	policy.RetryCount++
	attemptTime := now
	policy.LastAttemptAt = &attemptTime
	policy.UpdatedAt = now

	err := restartFn(ctx, svcName)
	succeeded := err == nil
	if err != nil {
		policy.LastResult = "failed: " + err.Error()
	} else {
		policy.LastResult = "restarted"
	}

	if policy.RetryCount >= policy.MaxRetries {
		policy.Halted = true
	}

	st.policies[svcName] = policy
	_ = st.saveLocked()

	if s.audit != nil {
		res := audit.ResultAccepted
		if err != nil {
			res = audit.ResultRejected
		}
		_ = s.audit.Append(audit.Record{
			Action: "alerts.recovery.attempt",
			Params: map[string]any{
				"service":    svcName,
				"retryCount": policy.RetryCount,
				"halted":     policy.Halted,
			},
			Result: res,
		})
	}

	reason := "restarted"
	if err != nil {
		reason = "restart_failed"
	}
	return RecoveryAttemptResult{
		Service:   svcName,
		Attempted: true,
		Succeeded: succeeded,
		Halted:    policy.Halted,
		Reason:    reason,
		Policy:    policy,
	}
}

func (s *Service) defaultRestartService(ctx context.Context, name string) error {
	if !allowedRecoveryServices[name] {
		return fmt.Errorf("service %q is not allowlisted", name)
	}
	if s.cfg.DryRun {
		return nil
	}
	if _, err := exec.LookPath("systemctl"); err != nil {
		return errors.New("systemctl not available")
	}
	cmdCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	out, err := exec.CommandContext(cmdCtx, "systemctl", "restart", name).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%w: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func readLoadAndCores() (float64, int, error) {
	data, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return 0, 0, err
	}
	fields := strings.Fields(string(data))
	if len(fields) == 0 {
		return 0, 0, errors.New("empty /proc/loadavg")
	}
	load1, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return 0, 0, err
	}
	cores := 1
	if cpuData, err := os.ReadFile("/proc/cpuinfo"); err == nil {
		count := 0
		for _, line := range strings.Split(string(cpuData), "\n") {
			if strings.HasPrefix(line, "processor") {
				count++
			}
		}
		if count > 0 {
			cores = count
		}
	}
	return load1, cores, nil
}

func scoreToGrade(score int) string {
	switch {
	case score >= 90:
		return "A"
	case score >= 80:
		return "B"
	case score >= 70:
		return "C"
	case score >= 55:
		return "D"
	default:
		return "F"
	}
}

func clampInt(v, min, max int) int {
	if v < min {
		return min
	}
	if v > max {
		return max
	}
	return v
}
