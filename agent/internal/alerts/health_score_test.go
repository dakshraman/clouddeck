package alerts

import (
	"context"
	"errors"
	"testing"
	"time"

	"clouddeck/agent/internal/config"
)

func TestComputeHealthScoreWeightedAndMissingData(t *testing.T) {
	now := time.Date(2026, 12, 18, 8, 0, 0, 0, time.UTC)

	// 1. All components healthy -> 100, Grade A, 100% coverage
	healthy := ComputeHealthScoreFromInput(HealthScoreInput{
		Timestamp:       now,
		Load1:           0.5,
		CPUCores:        4,
		MemoryPercent:   40,
		SwapPercent:     5,
		DiskPercent:     35,
		ServicesTotal:   4,
		ServicesActive:  4,
		SSLCertsChecked: 2,
	})
	if healthy.Score != 100 || healthy.Grade != "A" || healthy.Status != "healthy" {
		t.Fatalf("expected 100/A/healthy, got %d/%s/%s", healthy.Score, healthy.Grade, healthy.Status)
	}
	if healthy.CoveragePercent != 100 || healthy.MissingDataCount != 0 {
		t.Fatalf("expected 100%% coverage and 0 missing, got %.1f%% / %d", healthy.CoveragePercent, healthy.MissingDataCount)
	}

	// Verify weights sum to 100 and every component has a ResourceHref
	weightSum := 0
	for _, c := range healthy.Components {
		weightSum += c.Weight
		if c.ResourceHref == "" {
			t.Errorf("component %q missing ResourceHref", c.Name)
		}
	}
	if weightSum != 100 {
		t.Fatalf("expected component weights to sum to 100, got %d", weightSum)
	}

	// 2. Weighted degradation:
	// CPU (20): healthy -> 100
	// Memory (25): 92% -> 45
	// Disk (20): 90% -> 40
	// Services (25): 2 of 4 active -> 50
	// SSL (10): missing -> excluded from denominator (availableWeight = 90)
	// Weighted sum = 20*100 + 25*45 + 20*40 + 25*50 = 2000 + 1125 + 800 + 1250 = 5175
	// Score = round(5175 / 90) = round(57.5) = 58 -> Grade D
	degraded := ComputeHealthScoreFromInput(HealthScoreInput{
		Timestamp:        now,
		Load1:            1.0,
		CPUCores:         4,
		MemoryPercent:    92,
		SwapPercent:      10,
		DiskPercent:      90,
		ServicesTotal:    4,
		ServicesActive:   2,
		InactiveServices: []string{"mariadb", "redis-server"},
		SSLMissing:       true,
	})
	if degraded.Score != 58 {
		t.Fatalf("expected weighted score 58, got %d (components: %+v)", degraded.Score, degraded.Components)
	}
	if degraded.Grade != "D" || degraded.Status != "degraded" {
		t.Fatalf("expected Grade D / degraded, got %s / %s", degraded.Grade, degraded.Status)
	}
	if degraded.MissingDataCount != 1 || degraded.CoveragePercent != 90 {
		t.Fatalf("expected 1 missing and 90%% coverage, got %d / %.1f%%", degraded.MissingDataCount, degraded.CoveragePercent)
	}
}

func TestRecoveryPolicyRetryCeilingHaltsAfterMaxRetries(t *testing.T) {
	dir := t.TempDir()
	svc := New(config.Config{StateDir: dir, DryRun: true}, nil)
	current := time.Date(2026, 12, 18, 9, 0, 0, 0, time.UTC)
	svc.nowFn = func() time.Time { return current }
	ctx := context.Background()

	// Opt-in disabled by default
	resDisabled := svc.EvaluateRecovery(ctx, "nginx", false, false, nil)
	if resDisabled.Attempted || resDisabled.Reason != "recovery_disabled" {
		t.Fatalf("expected recovery_disabled by default, got %+v", resDisabled)
	}

	// Enable with MaxRetries=2, CooldownSec=60
	_, err := svc.UpdateRecoveryPolicy(ctx, RecoveryPolicyUpdate{
		Service:     "nginx",
		Enabled:     true,
		MaxRetries:  2,
		CooldownSec: 60,
	})
	if err != nil {
		t.Fatalf("UpdateRecoveryPolicy: %v", err)
	}

	calls := 0
	failRestart := func(context.Context, string) error {
		calls++
		return errors.New("unit failed to start")
	}

	// Attempt 1
	r1 := svc.EvaluateRecovery(ctx, "nginx", false, false, failRestart)
	if !r1.Attempted || r1.Halted || r1.Policy.RetryCount != 1 {
		t.Fatalf("attempt 1 unexpected: %+v", r1)
	}

	// Within cooldown -> suppressed
	current = current.Add(30 * time.Second)
	rCooldown := svc.EvaluateRecovery(ctx, "nginx", false, false, failRestart)
	if rCooldown.Attempted || !rCooldown.Suppressed || rCooldown.Reason != "cooldown_active" {
		t.Fatalf("expected cooldown suppression, got %+v", rCooldown)
	}

	// Advance past cooldown -> Attempt 2 hits MaxRetries=2 -> Halted=true
	current = current.Add(61 * time.Second)
	r2 := svc.EvaluateRecovery(ctx, "nginx", false, false, failRestart)
	if !r2.Attempted || !r2.Halted || !r2.Policy.Halted || r2.Policy.RetryCount != 2 {
		t.Fatalf("expected Halted=true on retry 2, got %+v", r2)
	}

	// Attempt 3 must be blocked by Halted ceiling without calling failRestart
	current = current.Add(120 * time.Second)
	r3 := svc.EvaluateRecovery(ctx, "nginx", false, false, failRestart)
	if r3.Attempted || !r3.Halted || r3.Reason != "max_retries_reached" {
		t.Fatalf("expected max_retries_reached halt, got %+v", r3)
	}
	if calls != 2 {
		t.Fatalf("expected restartFn to be called exactly 2 times, got %d", calls)
	}

	// Manual reset clears Halted & RetryCount
	resetPol, err := svc.UpdateRecoveryPolicy(ctx, RecoveryPolicyUpdate{
		Service:     "nginx",
		Enabled:     true,
		MaxRetries:  2,
		CooldownSec: 60,
		ResetHalt:   true,
	})
	if err != nil {
		t.Fatalf("reset UpdateRecoveryPolicy: %v", err)
	}
	if resetPol.Halted || resetPol.RetryCount != 0 {
		t.Fatalf("expected reset policy to clear Halted and RetryCount, got %+v", resetPol)
	}
}

func TestRecoveryPolicyMaintenanceAndIntentionalStopSuppression(t *testing.T) {
	dir := t.TempDir()
	svc := New(config.Config{StateDir: dir, DryRun: true}, nil)
	ctx := context.Background()

	if _, err := svc.UpdateRecoveryPolicy(ctx, RecoveryPolicyUpdate{
		Service:     "mariadb",
		Enabled:     true,
		MaxRetries:  3,
		CooldownSec: 60,
	}); err != nil {
		t.Fatalf("UpdateRecoveryPolicy: %v", err)
	}

	calls := 0
	restartFn := func(context.Context, string) error {
		calls++
		return nil
	}

	// Maintenance window suppresses recovery
	rMaint := svc.EvaluateRecovery(ctx, "mariadb", true, false, restartFn)
	if rMaint.Attempted || !rMaint.Suppressed || rMaint.Reason != "maintenance_window" {
		t.Fatalf("expected maintenance_window suppression, got %+v", rMaint)
	}
	if rMaint.Policy.RetryCount != 0 {
		t.Fatalf("expected RetryCount=0 during maintenance, got %d", rMaint.Policy.RetryCount)
	}

	// Intentional stop suppresses recovery
	rStop := svc.EvaluateRecovery(ctx, "mariadb", false, true, restartFn)
	if rStop.Attempted || !rStop.Suppressed || rStop.Reason != "intentional_stop" {
		t.Fatalf("expected intentional_stop suppression, got %+v", rStop)
	}
	if calls != 0 {
		t.Fatalf("expected 0 restart calls when suppressed, got %d", calls)
	}
}
