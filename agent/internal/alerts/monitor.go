package alerts

import (
	"context"
	"crypto/x509"
	"encoding/pem"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const (
	defaultProactiveCooldown = 6 * time.Hour
	defaultCheckInterval     = 15 * time.Minute
	diskThresholdPercent     = 85.0
	memThresholdPercent      = 90.0
	sslExpiryWindow          = 14 * 24 * time.Hour
)

var coreServices = []string{"nginx", "mariadb", "postgresql", "redis-server"}

// CheckFinding describes a single threshold, service, or SSL expiry issue.
type CheckFinding struct {
	Key       string         `json:"key"`
	Type      string         `json:"type"`     // "disk" | "memory" | "swap" | "service" | "ssl"
	Severity  string         `json:"severity"` // "critical" | "warning"
	Title     string         `json:"title"`
	Message   string         `json:"message"`
	Metrics   map[string]any `json:"metrics,omitempty"`
	AlertSent bool           `json:"alertSent"`
	Cooldown  bool           `json:"cooldown,omitempty"`
}

// CheckResult summarizes a proactive health and threshold evaluation.
type CheckResult struct {
	CheckedAt        time.Time      `json:"checkedAt"`
	Healthy          bool           `json:"healthy"`
	DiskPercent      float64        `json:"diskPercent"`
	MemoryPercent    float64        `json:"memoryPercent"`
	SwapPercent      float64        `json:"swapPercent"`
	Findings         []CheckFinding `json:"findings"`
	AlertsDispatched int            `json:"alertsDispatched"`
}

// Start launches the background threshold check ticker (disabled in DryRun).
func (s *Service) Start() {
	if s.cfg.DryRun {
		return
	}
	go func() {
		ticker := time.NewTicker(defaultCheckInterval)
		defer ticker.Stop()
		for {
			select {
			case <-s.stopCh:
				return
			case <-ticker.C:
				ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
				s.CheckThresholds(ctx)
				cancel()
			}
		}
	}()
}

// Stop halts the background threshold check ticker.
func (s *Service) Stop() {
	s.stopOnce.Do(func() {
		close(s.stopCh)
	})
}

// CheckThresholds evaluates disk, memory/swap, core services, and Let's Encrypt SSL expiry,
// dispatching alerts per key while respecting the proactive cooldown window.
func (s *Service) CheckThresholds(ctx context.Context) CheckResult {
	now := s.nowFn()
	result := CheckResult{
		CheckedAt: now,
		Healthy:   true,
		Findings:  []CheckFinding{},
	}

	var candidates []CheckFinding

	// 1. Root filesystem disk usage > 85%
	if diskPct, totalBytes, usedBytes, err := s.diskUsageFn(); err == nil {
		result.DiskPercent = math.Round(diskPct*10) / 10
		if diskPct > diskThresholdPercent {
			sev := "warning"
			if diskPct > 95 {
				sev = "critical"
			}
			candidates = append(candidates, CheckFinding{
				Key:      "proactive:disk:/",
				Type:     "disk",
				Severity: sev,
				Title:    "Root Disk Usage High",
				Message:  fmt.Sprintf("Root filesystem (/) usage is %.1f%% (threshold: %.0f%%).", diskPct, diskThresholdPercent),
				Metrics: map[string]any{
					"mount":       "/",
					"usedPercent": result.DiskPercent,
					"usedBytes":   usedBytes,
					"totalBytes":  totalBytes,
				},
			})
		}
	}

	// 2. Memory and Swap usage > 90%
	memPct, swapPct, memTotal, swapTotal := s.readMemAndSwap()
	result.MemoryPercent = math.Round(memPct*10) / 10
	result.SwapPercent = math.Round(swapPct*10) / 10

	if memTotal > 0 && memPct > memThresholdPercent {
		sev := "warning"
		if memPct > 95 {
			sev = "critical"
		}
		candidates = append(candidates, CheckFinding{
			Key:      "proactive:memory",
			Type:     "memory",
			Severity: sev,
			Title:    "Memory Usage High",
			Message:  fmt.Sprintf("Memory usage is %.1f%% (threshold: %.0f%%).", memPct, memThresholdPercent),
			Metrics: map[string]any{
				"usedPercent": result.MemoryPercent,
				"totalKB":     memTotal,
			},
		})
	}

	if swapTotal > 0 && swapPct > memThresholdPercent {
		candidates = append(candidates, CheckFinding{
			Key:      "proactive:swap",
			Type:     "swap",
			Severity: "warning",
			Title:    "Swap Usage High",
			Message:  fmt.Sprintf("Swap usage is %.1f%% (threshold: %.0f%%).", swapPct, memThresholdPercent),
			Metrics: map[string]any{
				"usedPercent": result.SwapPercent,
				"totalKB":     swapTotal,
			},
		})
	}

	// 3. Core services inactive (if installed)
	for _, svcName := range coreServices {
		installed, active := s.serviceActiveFn(ctx, svcName)
		if installed && !active {
			candidates = append(candidates, CheckFinding{
				Key:      "proactive:service:" + svcName,
				Type:     "service",
				Severity: "critical",
				Title:    fmt.Sprintf("Service Down: %s", svcName),
				Message:  fmt.Sprintf("Core service %s is installed but not active.", svcName),
				Metrics: map[string]any{
					"service": svcName,
					"state":   "inactive",
				},
			})
		}
	}

	// 4. SSL certs in /etc/letsencrypt/live/*/cert.pem expiring within 14 days
	candidates = append(candidates, s.checkSSLExpiry(now)...)

	cooldown := s.proactiveCooldown
	if cooldown <= 0 {
		cooldown = defaultProactiveCooldown
	}

	for _, f := range candidates {
		sent, inCooldown, _ := s.dispatchWithKey(ctx, f.Key, cooldown, Alert{
			Type:      f.Type,
			Severity:  f.Severity,
			Title:     f.Title,
			Message:   f.Message,
			Metrics:   f.Metrics,
			Timestamp: now,
		}, true)
		f.AlertSent = sent
		f.Cooldown = inCooldown
		if sent {
			result.AlertsDispatched++
		}
		result.Findings = append(result.Findings, f)
	}

	result.Healthy = len(result.Findings) == 0
	return result
}

func (s *Service) readMemAndSwap() (memPct, swapPct float64, memTotalKB, swapTotalKB uint64) {
	data, err := os.ReadFile(s.memInfoPath)
	if err != nil {
		return 0, 0, 0, 0
	}

	var memAvailKB, memFreeKB, swapFreeKB uint64
	var hasMemAvail bool

	for _, line := range strings.Split(string(data), "\n") {
		key, val, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		fields := strings.Fields(val)
		if len(fields) == 0 {
			continue
		}
		n, err := strconv.ParseUint(fields[0], 10, 64)
		if err != nil {
			continue
		}
		switch key {
		case "MemTotal":
			memTotalKB = n
		case "MemAvailable":
			memAvailKB = n
			hasMemAvail = true
		case "MemFree":
			memFreeKB = n
		case "SwapTotal":
			swapTotalKB = n
		case "SwapFree":
			swapFreeKB = n
		}
	}

	if memTotalKB > 0 {
		if !hasMemAvail {
			memAvailKB = memFreeKB
		}
		if memAvailKB > memTotalKB {
			memAvailKB = memTotalKB
		}
		memPct = float64(memTotalKB-memAvailKB) / float64(memTotalKB) * 100
	}

	if swapTotalKB > 0 {
		if swapFreeKB > swapTotalKB {
			swapFreeKB = swapTotalKB
		}
		swapPct = float64(swapTotalKB-swapFreeKB) / float64(swapTotalKB) * 100
	}

	return memPct, swapPct, memTotalKB, swapTotalKB
}

func (s *Service) defaultServiceActive(ctx context.Context, name string) (installed bool, active bool) {
	if s.cfg.DryRun {
		return false, false
	}
	if _, err := exec.LookPath("systemctl"); err != nil {
		return false, false
	}
	checkCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()

	out, err := exec.CommandContext(checkCtx, "systemctl", "show", "-p", "LoadState,ActiveState", "--value", name).Output()
	if err != nil {
		return false, false
	}
	lines := strings.Split(strings.TrimSpace(string(out)), "\n")
	if len(lines) < 2 {
		return false, false
	}
	loadState := strings.TrimSpace(lines[0])
	activeState := strings.TrimSpace(lines[1])
	if loadState != "loaded" {
		return false, false
	}
	return true, activeState == "active"
}

func (s *Service) checkSSLExpiry(now time.Time) []CheckFinding {
	matches, err := filepath.Glob(s.letsEncryptGlob)
	if err != nil || len(matches) == 0 {
		return nil
	}

	var findings []CheckFinding
	for _, certPath := range matches {
		data, err := os.ReadFile(certPath)
		if err != nil {
			continue
		}
		block, _ := pem.Decode(data)
		if block == nil {
			continue
		}
		cert, err := x509.ParseCertificate(block.Bytes)
		if err != nil {
			continue
		}

		remaining := cert.NotAfter.Sub(now)
		if remaining > sslExpiryWindow {
			continue
		}

		domain := filepath.Base(filepath.Dir(certPath))
		if domain == "" || domain == "." {
			domain = cert.Subject.CommonName
		}

		daysLeft := int(math.Floor(remaining.Hours() / 24))
		sev := "warning"
		if remaining <= 3*24*time.Hour {
			sev = "critical"
		}

		msg := fmt.Sprintf("SSL certificate for %s expires in %d days (%s).", domain, daysLeft, cert.NotAfter.Format("2006-01-02"))
		if remaining <= 0 {
			msg = fmt.Sprintf("SSL certificate for %s expired on %s.", domain, cert.NotAfter.Format("2006-01-02"))
		}

		findings = append(findings, CheckFinding{
			Key:      "proactive:ssl:" + domain,
			Type:     "ssl",
			Severity: sev,
			Title:    fmt.Sprintf("SSL Certificate Expiring: %s", domain),
			Message:  msg,
			Metrics: map[string]any{
				"domain":    domain,
				"daysLeft":  daysLeft,
				"expiresAt": cert.NotAfter.Format(time.RFC3339),
			},
		})
	}
	return findings
}
