package monitoring

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"clouddeck/agent/internal/config"
)

func TestDryRunSnapshot(t *testing.T) {
	cfg := config.Config{
		DryRun:   true,
		StateDir: t.TempDir(),
	}
	svc := New(cfg, nil, nil, nil, nil)
	snap := svc.Snapshot(context.Background(), "1h")

	if snap.Range != Range1h {
		t.Fatalf("expected range 1h, got %s", snap.Range)
	}
	if snap.CPU.Cores == 0 || len(snap.CPU.PerCore) != snap.CPU.Cores {
		t.Fatalf("expected perCore length %d, got %d", snap.CPU.Cores, len(snap.CPU.PerCore))
	}
	if snap.Memory.TotalBytes == 0 || snap.Memory.UsedBytes == 0 {
		t.Fatalf("expected non-zero memory breakdown, got %+v", snap.Memory)
	}
	if len(snap.Network.Interfaces) == 0 {
		t.Fatalf("expected at least one network interface in DryRun")
	}
	if len(snap.DiskIO.Devices) == 0 {
		t.Fatalf("expected at least one disk device in DryRun")
	}
	if len(snap.Hardware) == 0 {
		t.Fatalf("expected hardware sensors in DryRun")
	}
	if len(snap.History) == 0 {
		t.Fatalf("expected snapshot to record initial history point")
	}
}

func TestRingBufferRangeFilteringAndPersistence(t *testing.T) {
	stateDir := t.TempDir()
	cfg := config.Config{
		DryRun:   true,
		StateDir: stateDir,
	}
	svc := New(cfg, nil, nil, nil, nil)

	now := time.Now().UTC()
	// Insert points across 30d, 7d, 24h, 6h, and 1h windows.
	svc.RecordPoint(MetricPoint{Timestamp: now.Add(-20 * 24 * time.Hour), CPUPercent: 10})
	svc.RecordPoint(MetricPoint{Timestamp: now.Add(-5 * 24 * time.Hour), CPUPercent: 20})
	svc.RecordPoint(MetricPoint{Timestamp: now.Add(-12 * time.Hour), CPUPercent: 30})
	svc.RecordPoint(MetricPoint{Timestamp: now.Add(-3 * time.Hour), CPUPercent: 40})
	svc.RecordPoint(MetricPoint{Timestamp: now.Add(-15 * time.Minute), CPUPercent: 50})

	if got := len(svc.HistoryForRange(Range1h)); got != 1 {
		t.Fatalf("expected 1 point in 1h window, got %d", got)
	}
	if got := len(svc.HistoryForRange(Range6h)); got != 2 {
		t.Fatalf("expected 2 points in 6h window, got %d", got)
	}
	if got := len(svc.HistoryForRange(Range24h)); got != 3 {
		t.Fatalf("expected 3 points in 24h window, got %d", got)
	}
	if got := len(svc.HistoryForRange(Range7d)); got != 4 {
		t.Fatalf("expected 4 points in 7d window, got %d", got)
	}
	if got := len(svc.HistoryForRange(Range30d)); got != 5 {
		t.Fatalf("expected 5 points in 30d window, got %d", got)
	}

	// Persist and reload into a fresh Service.
	svc.saveHistory()
	histFile := filepath.Join(stateDir, "monitoring_history.json")
	if _, err := os.Stat(histFile); err != nil {
		t.Fatalf("expected monitoring_history.json to exist: %v", err)
	}

	reloaded := New(cfg, nil, nil, nil, nil)
	if got := len(reloaded.HistoryForRange(Range30d)); got != 5 {
		t.Fatalf("expected 5 points after reload, got %d", got)
	}
}

func TestServiceHistoryRecording(t *testing.T) {
	cfg := config.Config{
		DryRun:   false,
		StateDir: t.TempDir(),
	}
	svc := New(cfg, nil, nil, nil, nil)

	svc.RecordServiceEvent("nginx", "stop", "Stopped by operator", 0)
	svc.RecordServiceEvent("mysql", "crash", "Process exited with code 137", 12)

	events := svc.GetServiceHistory(context.Background(), 10)
	if len(events) != 2 {
		t.Fatalf("expected 2 service events, got %d", len(events))
	}
	// Newest first.
	if events[0].Service != "mysql" || events[0].Event != "crash" || events[0].DowntimeSeconds != 12 {
		t.Fatalf("unexpected first event: %+v", events[0])
	}
	if events[1].Service != "nginx" || events[1].Event != "stop" {
		t.Fatalf("unexpected second event: %+v", events[1])
	}

	limited := svc.GetServiceHistory(context.Background(), 1)
	if len(limited) != 1 {
		t.Fatalf("expected 1 limited event, got %d", len(limited))
	}
}

func TestDiagnoseHealthyAndCritical(t *testing.T) {
	cfg := config.Config{
		DryRun:   true,
		StateDir: t.TempDir(),
	}
	svc := New(cfg, nil, nil, nil, nil)

	// Baseline DryRun should be healthy.
	diag := svc.Diagnose(context.Background(), "1h")
	if diag.Severity != "healthy" {
		t.Fatalf("expected healthy severity on baseline DryRun, got %s (%s)", diag.Severity, diag.Summary)
	}
	if len(diag.Recommendations) == 0 {
		t.Fatalf("expected at least one recommendation")
	}

	// Inject a CPU spike + service crash -> should escalate to critical.
	svc.RecordPoint(MetricPoint{
		Timestamp:  time.Now().UTC().Add(-2 * time.Minute),
		CPUPercent: 97.5,
		MemPercent: 85.0,
		Load1:      6.4,
	})
	svc.RecordServiceEvent("php-fpm", "crash", "OOM killed", 18)

	critDiag := svc.Diagnose(context.Background(), "1h")
	if critDiag.Severity != "critical" {
		t.Fatalf("expected critical severity after spike+crash, got %s", critDiag.Severity)
	}
	if len(critDiag.Findings) < 2 {
		t.Fatalf("expected at least 2 findings, got %d", len(critDiag.Findings))
	}
}

func TestBackgroundSamplerStartStop(t *testing.T) {
	cfg := config.Config{
		DryRun:   true,
		StateDir: t.TempDir(),
	}
	svc := New(cfg, nil, nil, nil, nil)
	svc.sampleInterval = 25 * time.Millisecond

	svc.Start()
	time.Sleep(80 * time.Millisecond)
	svc.Stop()

	hist := svc.HistoryForRange(Range1h)
	if len(hist) == 0 {
		t.Fatalf("expected background sampler to record at least 1 point")
	}
}
