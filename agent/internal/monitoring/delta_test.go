package monitoring

import (
	"context"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"clouddeck/agent/internal/config"
)

func TestDeltaSnapshotCursorLifecycle(t *testing.T) {
	cfg := config.Config{
		DryRun:   true,
		StateDir: t.TempDir(),
	}
	svc := New(cfg, nil, nil, nil, nil)

	base := time.Now().UTC().Add(-10 * time.Minute)
	svc.RecordPoint(MetricPoint{Timestamp: base, CPUPercent: 15})
	svc.RecordPoint(MetricPoint{Timestamp: base.Add(1 * time.Minute), CPUPercent: 25})

	// 1. Initial read with empty cursor returns full history.
	initial := svc.SnapshotSince(context.Background(), "1h", "")
	if initial.ResetRequired {
		t.Fatalf("expected ResetRequired=false on initial read")
	}
	if initial.IsDelta {
		t.Fatalf("expected IsDelta=false on initial read")
	}
	if initial.NextCursor == "" {
		t.Fatalf("expected non-empty NextCursor")
	}
	if initial.SampleIntervalSeconds < 1 {
		t.Fatalf("expected SampleIntervalSeconds >= 1, got %d", initial.SampleIntervalSeconds)
	}
	initialCount := len(initial.History)
	if initialCount < 2 {
		t.Fatalf("expected at least 2 initial points, got %d", initialCount)
	}

	// 2. Immediate repeat read returns 0 new points (delta mode).
	noChange := svc.SnapshotSince(context.Background(), "1h", initial.NextCursor)
	if noChange.ResetRequired {
		t.Fatalf("expected ResetRequired=false on repeat read")
	}
	if !noChange.IsDelta {
		t.Fatalf("expected IsDelta=true on repeat read")
	}
	if noChange.History == nil || len(noChange.History) != 0 {
		t.Fatalf("expected empty non-nil delta history, got %#v", noChange.History)
	}

	// 3. Record 2 newer points; repeat read returns ONLY those 2 points.
	p3 := MetricPoint{Timestamp: time.Now().UTC().Add(10 * time.Millisecond), CPUPercent: 55}
	p4 := MetricPoint{Timestamp: time.Now().UTC().Add(20 * time.Millisecond), CPUPercent: 65}
	svc.RecordPoint(p3)
	svc.RecordPoint(p4)

	delta := svc.SnapshotSince(context.Background(), "1h", noChange.NextCursor)
	if delta.ResetRequired {
		t.Fatalf("expected ResetRequired=false on valid delta read")
	}
	if !delta.IsDelta {
		t.Fatalf("expected IsDelta=true on valid delta read")
	}
	if len(delta.History) != 2 {
		t.Fatalf("expected 2 delta points, got %d", len(delta.History))
	}
	if delta.History[0].CPUPercent != 55 || delta.History[1].CPUPercent != 65 {
		t.Fatalf("unexpected delta points: %+v", delta.History)
	}
	if delta.NextCursor == noChange.NextCursor {
		t.Fatalf("expected NextCursor to advance after delta points")
	}

	// 4. Expired cursor (older than 1h window) sets ResetRequired=true and returns full history.
	expiredCursor := encodeCursor(Range1h, time.Now().UTC().Add(-2*time.Hour))
	expired := svc.SnapshotSince(context.Background(), "1h", expiredCursor)
	if !expired.ResetRequired {
		t.Fatalf("expected ResetRequired=true for expired cursor")
	}
	if expired.IsDelta {
		t.Fatalf("expected IsDelta=false when ResetRequired=true")
	}
	if len(expired.History) < initialCount+2 {
		t.Fatalf("expected full history on reset, got %d points", len(expired.History))
	}

	// 5. Clock shift (cursor far in future) sets ResetRequired=true.
	futureCursor := encodeCursor(Range1h, time.Now().UTC().Add(2*time.Minute))
	shifted := svc.SnapshotSince(context.Background(), "1h", futureCursor)
	if !shifted.ResetRequired {
		t.Fatalf("expected ResetRequired=true for future/clock-shifted cursor")
	}

	// 6. Malformed cursor sets ResetRequired=true.
	bad := svc.SnapshotSince(context.Background(), "1h", "not-a-valid-cursor")
	if !bad.ResetRequired {
		t.Fatalf("expected ResetRequired=true for malformed cursor")
	}
}

func TestDeltaSnapshotCursorEvictedSetsResetRequired(t *testing.T) {
	cfg := config.Config{
		DryRun:   true,
		StateDir: t.TempDir(),
	}
	svc := New(cfg, nil, nil, nil, nil)

	// Fill highRes to capacity (maxHighResPoints = 360) within the last 30m.
	start := time.Now().UTC().Add(-30 * time.Minute)
	for i := 0; i < maxHighResPoints+10; i++ {
		svc.RecordPoint(MetricPoint{
			Timestamp:  start.Add(time.Duration(i) * 4 * time.Second),
			CPUPercent: float64(i % 100),
		})
	}

	// Cursor from before the oldest retained point (still within 1h window, but evicted).
	evictedCursor := encodeCursor(Range1h, start.Add(5*time.Second))
	res := svc.SnapshotSince(context.Background(), "1h", evictedCursor)
	if !res.ResetRequired {
		t.Fatalf("expected ResetRequired=true when ring buffer evicted cursor timestamp")
	}
	if len(res.History) != maxHighResPoints {
		t.Fatalf("expected full %d retained points on reset, got %d", maxHighResPoints, len(res.History))
	}
}

func TestDeltaSnapshotConcurrentFiveViewersShareSingleCollect(t *testing.T) {
	cfg := config.Config{
		DryRun:   true,
		StateDir: t.TempDir(),
	}
	svc := New(cfg, nil, nil, nil, nil)

	const viewers = 5
	var wg sync.WaitGroup
	startGate := make(chan struct{})
	results := make([]DeltaSnapshot, viewers)

	for i := 0; i < viewers; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-startGate
			results[idx] = svc.SnapshotSince(context.Background(), "1h", "")
		}(i)
	}

	close(startGate)
	wg.Wait()

	if got := svc.collectCountForTest(); got != 1 {
		t.Fatalf("expected 5 concurrent viewers to trigger exactly 1 collect, got %d", got)
	}

	for i := 0; i < viewers; i++ {
		if results[i].NextCursor == "" {
			t.Fatalf("viewer %d received empty NextCursor", i)
		}
		if results[i].CollectedAt.IsZero() {
			t.Fatalf("viewer %d received zero CollectedAt", i)
		}
	}

	// Repeat reads within the 5s cache window must also reuse the cached sample.
	for i := 0; i < viewers; i++ {
		_ = svc.SnapshotSince(context.Background(), "1h", results[i].NextCursor)
	}
	if got := svc.collectCountForTest(); got != 1 {
		t.Fatalf("expected cached sample reuse (<5s) to keep collect count at 1, got %d", got)
	}
}

func TestCompactPersistAndBakRecoveryFromCorruptJSON(t *testing.T) {
	stateDir := t.TempDir()
	cfg := config.Config{
		DryRun:   true,
		StateDir: stateDir,
	}
	svc := New(cfg, nil, nil, nil, nil)

	now := time.Now().UTC()
	svc.RecordPoint(MetricPoint{Timestamp: now.Add(-10 * time.Minute), CPUPercent: 22.5})
	svc.RecordPoint(MetricPoint{Timestamp: now.Add(-5 * time.Minute), CPUPercent: 33.5})

	// First persist writes primary file.
	if err := svc.CompactPersist(); err != nil {
		t.Fatalf("first CompactPersist failed: %v", err)
	}

	// Add a third point and persist again so .bak holds the 2-point valid snapshot.
	svc.RecordPoint(MetricPoint{Timestamp: now.Add(-1 * time.Minute), CPUPercent: 44.5})
	if err := svc.CompactPersist(); err != nil {
		t.Fatalf("second CompactPersist failed: %v", err)
	}

	histPath := filepath.Join(stateDir, "monitoring_history.json")
	bakPath := histPath + ".bak"
	if _, err := os.Stat(bakPath); err != nil {
		t.Fatalf("expected .bak file to exist: %v", err)
	}

	// Corrupt/truncate the primary monitoring_history.json.
	if err := os.WriteFile(histPath, []byte(`{"highRes":[{"timestamp":"2026-12-18T00:00:00Z","cpuPercent":`), 0o600); err != nil {
		t.Fatalf("failed to write corrupt primary file: %v", err)
	}

	// Fresh Service recovers from .bak and heals the primary file.
	reloaded := New(cfg, nil, nil, nil, nil)
	if err := reloaded.RecoverHistory(); err != nil {
		t.Fatalf("RecoverHistory failed: %v", err)
	}
	pts := reloaded.HistoryForRange(Range1h)
	if len(pts) != 2 {
		t.Fatalf("expected 2 points recovered from .bak, got %d", len(pts))
	}

	// Primary file should now be healed and loadable by a subsequent Service.
	reloaded2 := New(cfg, nil, nil, nil, nil)
	if err := reloaded2.RecoverHistory(); err != nil {
		t.Fatalf("RecoverHistory after heal failed: %v", err)
	}
	if got := len(reloaded2.HistoryForRange(Range1h)); got != 2 {
		t.Fatalf("expected 2 points from healed primary file, got %d", got)
	}

	// If both primary and .bak are corrupt, RecoverHistory returns an error.
	if err := os.WriteFile(histPath, []byte("{corrupt"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bakPath, []byte("{also-corrupt"), 0o600); err != nil {
		t.Fatal(err)
	}
	broken := New(cfg, nil, nil, nil, nil)
	if err := broken.RecoverHistory(); err == nil {
		t.Fatalf("expected RecoverHistory error when both primary and .bak are corrupt")
	}
}
