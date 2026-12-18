package profiles

import (
	"os"
	"path/filepath"
	"sync"
	"testing"

	"clouddeck/agent/internal/config"
)

func TestRecommendProfile(t *testing.T) {
	tests := []struct {
		name string
		hw   HardwareSummary
		want ProfileID
	}{
		{
			name: "512MB 1vCPU recommends eco",
			hw:   HardwareSummary{CPUCores: 1, TotalRAMMB: 512},
			want: ProfileEco,
		},
		{
			name: "1024MB 2vCPU recommends eco",
			hw:   HardwareSummary{CPUCores: 2, TotalRAMMB: 1024},
			want: ProfileEco,
		},
		{
			name: "2048MB 2vCPU recommends balanced",
			hw:   HardwareSummary{CPUCores: 2, TotalRAMMB: 2048},
			want: ProfileBalanced,
		},
		{
			name: "4096MB 4vCPU recommends performance",
			hw:   HardwareSummary{CPUCores: 4, TotalRAMMB: 4096},
			want: ProfilePerformance,
		},
		{
			name: "16384MB 8vCPU recommends performance",
			hw:   HardwareSummary{CPUCores: 8, TotalRAMMB: 16384},
			want: ProfilePerformance,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := RecommendProfile(tc.hw); got != tc.want {
				t.Fatalf("RecommendProfile(%+v) = %q, want %q", tc.hw, got, tc.want)
			}
		})
	}
}

func TestDefaultPresetsMatchPlan(t *testing.T) {
	eco, ok := Preset(ProfileEco)
	if !ok {
		t.Fatal("missing eco preset")
	}
	if eco != (ProfileConfig{30, 30, 60, 24, 1, UIMotionMinimal}) {
		t.Fatalf("unexpected eco preset: %+v", eco)
	}

	balanced, ok := Preset(ProfileBalanced)
	if !ok {
		t.Fatal("missing balanced preset")
	}
	if balanced != (ProfileConfig{10, 10, 30, 168, 3, UIMotionStandard}) {
		t.Fatalf("unexpected balanced preset: %+v", balanced)
	}

	perf, ok := Preset(ProfilePerformance)
	if !ok {
		t.Fatal("missing performance preset")
	}
	if perf != (ProfileConfig{5, 5, 10, 720, 5, UIMotionFull}) {
		t.Fatalf("unexpected performance preset: %+v", perf)
	}
}

func TestPersistenceAcrossReloadAndOverrides(t *testing.T) {
	stateDir := t.TempDir()
	cfg := config.Config{StateDir: stateDir}
	hw := HardwareSummary{CPUCores: 1, TotalRAMMB: 512, Platform: "linux"}

	svc := NewWithHardware(cfg, hw)
	initial := svc.State()
	if initial.ActiveProfile != ProfileEco || initial.RecommendedProfile != ProfileEco {
		t.Fatalf("expected eco active and recommended on 512MB/1vCPU, got active=%q recommended=%q", initial.ActiveProfile, initial.RecommendedProfile)
	}

	target := ProfileBalanced
	metricOverride := 15
	jobsOverride := 2
	updated, err := svc.Update(UpdateRequest{
		ActiveProfile: &target,
		Overrides: &ProfileOverrides{
			MetricIntervalSec: &metricOverride,
			MaxConcurrentJobs: &jobsOverride,
		},
	})
	if err != nil {
		t.Fatalf("Update failed: %v", err)
	}
	if updated.Effective.MetricIntervalSec != 15 || updated.Effective.MaxConcurrentJobs != 2 {
		t.Fatalf("overrides not applied: %+v", updated.Effective)
	}
	if updated.Effective.RefreshIntervalSec != 10 {
		t.Fatalf("expected balanced RefreshIntervalSec=10, got %d", updated.Effective.RefreshIntervalSec)
	}

	persistFile := filepath.Join(stateDir, "performance_profile.json")
	if _, err := os.Stat(persistFile); err != nil {
		t.Fatalf("expected persisted file at %s: %v", persistFile, err)
	}

	reloaded := NewWithHardware(cfg, hw)
	st := reloaded.State()
	if st.ActiveProfile != ProfileBalanced {
		t.Fatalf("reloaded ActiveProfile = %q, want balanced", st.ActiveProfile)
	}
	if st.Effective.MetricIntervalSec != 15 || st.Effective.MaxConcurrentJobs != 2 {
		t.Fatalf("reloaded overrides lost: %+v", st.Effective)
	}
}

func TestNeverSilentlyShortenStoredHistoryAndReset(t *testing.T) {
	stateDir := t.TempDir()
	cfg := config.Config{StateDir: stateDir}
	hw := HardwareSummary{CPUCores: 1, TotalRAMMB: 512, Platform: "linux"}

	svc := NewWithHardware(cfg, hw)

	perf := ProfilePerformance
	st, err := svc.Update(UpdateRequest{ActiveProfile: &perf})
	if err != nil {
		t.Fatalf("Update to performance failed: %v", err)
	}
	if st.RetentionFloorHours != 720 {
		t.Fatalf("expected RetentionFloorHours=720, got %d", st.RetentionFloorHours)
	}

	// Switch to Eco (24h retention): stored history floor must remain 720h with an explanatory note.
	eco := ProfileEco
	st, err = svc.Update(UpdateRequest{ActiveProfile: &eco})
	if err != nil {
		t.Fatalf("Update to eco failed: %v", err)
	}
	if st.Effective.RetentionHours != 24 {
		t.Fatalf("expected Effective.RetentionHours=24, got %d", st.Effective.RetentionHours)
	}
	if st.RetentionFloorHours != 720 {
		t.Fatalf("stored history floor shortened: got %d, want 720", st.RetentionFloorHours)
	}
	if st.RetentionNote == "" {
		t.Fatal("expected RetentionNote explaining preserved history")
	}

	// Reset restores recommended profile (Eco) and clears overrides, still preserving RetentionFloorHours.
	metricOverride := 12
	if _, err := svc.Update(UpdateRequest{Overrides: &ProfileOverrides{MetricIntervalSec: &metricOverride}}); err != nil {
		t.Fatalf("Update overrides failed: %v", err)
	}
	resetState, err := svc.Reset()
	if err != nil {
		t.Fatalf("Reset failed: %v", err)
	}
	if resetState.ActiveProfile != ProfileEco {
		t.Fatalf("Reset ActiveProfile = %q, want eco", resetState.ActiveProfile)
	}
	if resetState.Overrides.MetricIntervalSec != nil {
		t.Fatalf("expected overrides cleared after reset, got %+v", resetState.Overrides)
	}
	if resetState.Effective.MetricIntervalSec != 30 {
		t.Fatalf("expected eco MetricIntervalSec=30 after reset, got %d", resetState.Effective.MetricIntervalSec)
	}
	if resetState.RetentionFloorHours != 720 {
		t.Fatalf("Reset shortened stored history floor: got %d, want 720", resetState.RetentionFloorHours)
	}
}

func TestValidationAndConcurrency(t *testing.T) {
	stateDir := t.TempDir()
	svc := NewWithHardware(config.Config{StateDir: stateDir}, HardwareSummary{CPUCores: 2, TotalRAMMB: 2048})

	badID := ProfileID("turbo")
	if _, err := svc.Update(UpdateRequest{ActiveProfile: &badID}); err == nil {
		t.Fatal("expected error for invalid profile ID")
	}

	badInterval := 0
	if _, err := svc.Update(UpdateRequest{Overrides: &ProfileOverrides{MetricIntervalSec: &badInterval}}); err == nil {
		t.Fatal("expected error for metricIntervalSec < 1")
	}

	badMotion := "hyper"
	if _, err := svc.Update(UpdateRequest{Overrides: &ProfileOverrides{UIMotion: &badMotion}}); err == nil {
		t.Fatal("expected error for invalid uiMotion")
	}

	var mu sync.Mutex
	var events int
	svc.RegisterOnChange(func(st ProfileState) {
		mu.Lock()
		events++
		mu.Unlock()
	})

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			if idx%2 == 0 {
				p := ProfileBalanced
				_, _ = svc.Update(UpdateRequest{ActiveProfile: &p})
			} else {
				_ = svc.State()
			}
		}(i)
	}
	wg.Wait()

	mu.Lock()
	if events != 4 {
		t.Fatalf("expected 4 change notifications, got %d", events)
	}
	mu.Unlock()
}
