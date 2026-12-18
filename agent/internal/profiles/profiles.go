package profiles

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/config"
)

// ProfileID identifies a built-in performance profile preset.
type ProfileID string

const (
	ProfileEco         ProfileID = "eco"
	ProfileBalanced    ProfileID = "balanced"
	ProfilePerformance ProfileID = "performance"
)

const (
	UIMotionMinimal  = "minimal"
	UIMotionStandard = "standard"
	UIMotionFull     = "full"

	stateFileName = "performance_profile.json"
)

// ProfileConfig holds the effective tuning knobs for a performance profile.
type ProfileConfig struct {
	MetricIntervalSec  int    `json:"metricIntervalSec"`
	RefreshIntervalSec int    `json:"refreshIntervalSec"`
	ServiceProbeSec    int    `json:"serviceProbeSec"`
	RetentionHours     int    `json:"retentionHours"`
	MaxConcurrentJobs  int    `json:"maxConcurrentJobs"`
	UIMotion           string `json:"uiMotion"`
}

// ProfileOverrides holds optional per-field user overrides on top of a preset.
type ProfileOverrides struct {
	MetricIntervalSec  *int    `json:"metricIntervalSec,omitempty"`
	RefreshIntervalSec *int    `json:"refreshIntervalSec,omitempty"`
	ServiceProbeSec    *int    `json:"serviceProbeSec,omitempty"`
	RetentionHours     *int    `json:"retentionHours,omitempty"`
	MaxConcurrentJobs  *int    `json:"maxConcurrentJobs,omitempty"`
	UIMotion           *string `json:"uiMotion,omitempty"`
}

// HardwareSummary describes the detected host CPU and memory resources.
type HardwareSummary struct {
	CPUCores   int    `json:"cpuCores"`
	TotalRAMMB uint64 `json:"totalRamMb"`
	AvailRAMMB uint64 `json:"availRamMb,omitempty"`
	Platform   string `json:"platform,omitempty"`
}

// ProfileState is the persisted and API-returned state for performance profiles.
type ProfileState struct {
	ActiveProfile       ProfileID                   `json:"activeProfile"`
	RecommendedProfile  ProfileID                   `json:"recommendedProfile"`
	Effective           ProfileConfig               `json:"effective"`
	Overrides           ProfileOverrides            `json:"overrides"`
	Hardware            HardwareSummary             `json:"hardware"`
	Presets             map[ProfileID]ProfileConfig `json:"presets,omitempty"`
	RetentionFloorHours int                         `json:"retentionFloorHours"`
	RetentionNote       string                      `json:"retentionNote,omitempty"`
	UpdatedAt           time.Time                   `json:"updatedAt,omitempty"`
}

// UpdateRequest represents a PUT /v1/profiles payload.
type UpdateRequest struct {
	ActiveProfile  *ProfileID        `json:"activeProfile,omitempty"`
	Overrides      *ProfileOverrides `json:"overrides,omitempty"`
	ClearOverrides bool              `json:"clearOverrides,omitempty"`
}

type persistedProfile struct {
	ActiveProfile       ProfileID        `json:"activeProfile"`
	Overrides           ProfileOverrides `json:"overrides"`
	RetentionFloorHours int              `json:"retentionFloorHours"`
	UpdatedAt           time.Time        `json:"updatedAt"`
}

var defaultPresets = map[ProfileID]ProfileConfig{
	ProfileEco: {
		MetricIntervalSec:  30,
		RefreshIntervalSec: 30,
		ServiceProbeSec:    60,
		RetentionHours:     24,
		MaxConcurrentJobs:  1,
		UIMotion:           UIMotionMinimal,
	},
	ProfileBalanced: {
		MetricIntervalSec:  10,
		RefreshIntervalSec: 10,
		ServiceProbeSec:    30,
		RetentionHours:     168, // 7 days
		MaxConcurrentJobs:  3,
		UIMotion:           UIMotionStandard,
	},
	ProfilePerformance: {
		MetricIntervalSec:  5,
		RefreshIntervalSec: 5,
		ServiceProbeSec:    10,
		RetentionHours:     720, // 30 days
		MaxConcurrentJobs:  5,
		UIMotion:           UIMotionFull,
	},
}

// Preset returns a copy of the default configuration for the given profile ID.
func Preset(id ProfileID) (ProfileConfig, bool) {
	cfg, ok := defaultPresets[id]
	return cfg, ok
}

// AllPresets returns a copy of all built-in profile presets.
func AllPresets() map[ProfileID]ProfileConfig {
	out := make(map[ProfileID]ProfileConfig, len(defaultPresets))
	for k, v := range defaultPresets {
		out[k] = v
	}
	return out
}

// IsValidProfileID reports whether id is one of eco, balanced, or performance.
func IsValidProfileID(id ProfileID) bool {
	_, ok := defaultPresets[id]
	return ok
}

// RecommendProfile chooses a default profile based on detected CPU cores and RAM.
func RecommendProfile(hw HardwareSummary) ProfileID {
	if hw.CPUCores <= 1 || hw.TotalRAMMB <= 1024 {
		return ProfileEco
	}
	if hw.CPUCores >= 4 && hw.TotalRAMMB >= 4096 {
		return ProfilePerformance
	}
	return ProfileBalanced
}

// DetectHardware reads host CPU count and memory information.
func DetectHardware() HardwareSummary {
	hw := HardwareSummary{
		CPUCores: runtime.NumCPU(),
		Platform: runtime.GOOS,
	}
	totalMB, availMB := readProcMemInfo()
	hw.TotalRAMMB = totalMB
	hw.AvailRAMMB = availMB
	return hw
}

func readProcMemInfo() (totalMB, availMB uint64) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0, 0
	}
	defer f.Close()

	var totalKB, availKB uint64
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		if strings.HasPrefix(line, "MemTotal:") {
			totalKB = parseMemInfoKB(line)
		} else if strings.HasPrefix(line, "MemAvailable:") {
			availKB = parseMemInfoKB(line)
		}
		if totalKB > 0 && availKB > 0 {
			break
		}
	}
	return totalKB / 1024, availKB / 1024
}

func parseMemInfoKB(line string) uint64 {
	fields := strings.Fields(line)
	if len(fields) < 2 {
		return 0
	}
	v, err := strconv.ParseUint(fields[1], 10, 64)
	if err != nil {
		return 0
	}
	return v
}

// Service manages persisted per-node performance profile state and listeners.
type Service struct {
	mu        sync.RWMutex
	statePath string
	hardware  HardwareSummary
	state     ProfileState
	listeners []func(ProfileState)
}

// New initializes the performance profile service using host hardware detection.
func New(cfg config.Config) *Service {
	return NewWithHardware(cfg, DetectHardware())
}

// NewWithHardware initializes the service with an explicit hardware summary (useful for tests).
func NewWithHardware(cfg config.Config, hw HardwareSummary) *Service {
	stateDir := cfg.StateDir
	if strings.TrimSpace(stateDir) == "" {
		stateDir = "./data"
	}
	s := &Service{
		statePath: filepath.Join(stateDir, stateFileName),
		hardware:  hw,
	}
	s.loadOrInit()
	return s
}

func (s *Service) loadOrInit() {
	recommended := RecommendProfile(s.hardware)
	var persisted persistedProfile
	loaded := false

	if data, err := os.ReadFile(s.statePath); err == nil {
		if err := json.Unmarshal(data, &persisted); err == nil && IsValidProfileID(persisted.ActiveProfile) {
			if err := validateOverrides(persisted.Overrides); err == nil {
				loaded = true
			}
		}
	}

	if !loaded {
		base := defaultPresets[recommended]
		s.state = ProfileState{
			ActiveProfile:       recommended,
			RecommendedProfile:  recommended,
			Effective:           base,
			Overrides:           ProfileOverrides{},
			Hardware:            s.hardware,
			Presets:             AllPresets(),
			RetentionFloorHours: base.RetentionHours,
			UpdatedAt:           time.Now().UTC(),
		}
		return
	}

	effective := applyOverrides(defaultPresets[persisted.ActiveProfile], persisted.Overrides)
	floor := persisted.RetentionFloorHours
	if floor < effective.RetentionHours {
		floor = effective.RetentionHours
	}
	s.state = ProfileState{
		ActiveProfile:       persisted.ActiveProfile,
		RecommendedProfile:  recommended,
		Effective:           effective,
		Overrides:           cloneOverrides(persisted.Overrides),
		Hardware:            s.hardware,
		Presets:             AllPresets(),
		RetentionFloorHours: floor,
		RetentionNote:       retentionNote(effective.RetentionHours, floor),
		UpdatedAt:           persisted.UpdatedAt,
	}
}

// State returns a snapshot of the current profile state.
func (s *Service) State() ProfileState {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return cloneState(s.state)
}

// RegisterOnChange registers a callback invoked whenever the active profile or overrides change.
func (s *Service) RegisterOnChange(fn func(ProfileState)) {
	if fn == nil {
		return
	}
	s.mu.Lock()
	s.listeners = append(s.listeners, fn)
	s.mu.Unlock()
}

// Update validates and persists profile selection and/or overrides.
func (s *Service) Update(req UpdateRequest) (ProfileState, error) {
	s.mu.Lock()
	nextActive := s.state.ActiveProfile
	if req.ActiveProfile != nil {
		if !IsValidProfileID(*req.ActiveProfile) {
			s.mu.Unlock()
			return ProfileState{}, apierr.BadRequest("invalid_profile", fmt.Sprintf("invalid profile %q; expected eco, balanced, or performance", *req.ActiveProfile))
		}
		nextActive = *req.ActiveProfile
	}

	nextOverrides := cloneOverrides(s.state.Overrides)
	if req.ClearOverrides {
		nextOverrides = ProfileOverrides{}
	}
	if req.Overrides != nil {
		if err := validateOverrides(*req.Overrides); err != nil {
			s.mu.Unlock()
			return ProfileState{}, err
		}
		nextOverrides = cloneOverrides(*req.Overrides)
	}

	effective := applyOverrides(defaultPresets[nextActive], nextOverrides)
	// Never silently shorten stored history: keep the highest retention floor seen.
	floor := s.state.RetentionFloorHours
	if s.state.Effective.RetentionHours > floor {
		floor = s.state.Effective.RetentionHours
	}
	if effective.RetentionHours > floor {
		floor = effective.RetentionHours
	}

	nextState := ProfileState{
		ActiveProfile:       nextActive,
		RecommendedProfile:  s.state.RecommendedProfile,
		Effective:           effective,
		Overrides:           nextOverrides,
		Hardware:            s.hardware,
		Presets:             AllPresets(),
		RetentionFloorHours: floor,
		RetentionNote:       retentionNote(effective.RetentionHours, floor),
		UpdatedAt:           time.Now().UTC(),
	}

	if err := s.persistLocked(nextState); err != nil {
		s.mu.Unlock()
		return ProfileState{}, apierr.Internal("failed to persist performance profile: " + err.Error())
	}

	s.state = nextState
	listeners := append([]func(ProfileState){}, s.listeners...)
	snapshot := cloneState(nextState)
	s.mu.Unlock()

	for _, fn := range listeners {
		fn(snapshot)
	}
	return snapshot, nil
}

// Reset restores the hardware-recommended profile and clears all custom overrides
// without silently shortening previously stored history.
func (s *Service) Reset() (ProfileState, error) {
	s.mu.Lock()
	recommended := s.state.RecommendedProfile
	effective := defaultPresets[recommended]
	floor := s.state.RetentionFloorHours
	if s.state.Effective.RetentionHours > floor {
		floor = s.state.Effective.RetentionHours
	}
	if effective.RetentionHours > floor {
		floor = effective.RetentionHours
	}

	nextState := ProfileState{
		ActiveProfile:       recommended,
		RecommendedProfile:  recommended,
		Effective:           effective,
		Overrides:           ProfileOverrides{},
		Hardware:            s.hardware,
		Presets:             AllPresets(),
		RetentionFloorHours: floor,
		RetentionNote:       retentionNote(effective.RetentionHours, floor),
		UpdatedAt:           time.Now().UTC(),
	}

	if err := s.persistLocked(nextState); err != nil {
		s.mu.Unlock()
		return ProfileState{}, apierr.Internal("failed to persist reset performance profile: " + err.Error())
	}

	s.state = nextState
	listeners := append([]func(ProfileState){}, s.listeners...)
	snapshot := cloneState(nextState)
	s.mu.Unlock()

	for _, fn := range listeners {
		fn(snapshot)
	}
	return snapshot, nil
}

func (s *Service) persistLocked(st ProfileState) error {
	dir := filepath.Dir(s.statePath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	payload := persistedProfile{
		ActiveProfile:       st.ActiveProfile,
		Overrides:           st.Overrides,
		RetentionFloorHours: st.RetentionFloorHours,
		UpdatedAt:           st.UpdatedAt,
	}
	data, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, "performance_profile.*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpName, s.statePath); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func retentionNote(effectiveHours, floorHours int) string {
	if floorHours > effectiveHours {
		return fmt.Sprintf("Existing history up to %dh is preserved; shorter %dh retention applies only to new pruning.", floorHours, effectiveHours)
	}
	return ""
}

func applyOverrides(base ProfileConfig, ov ProfileOverrides) ProfileConfig {
	out := base
	if ov.MetricIntervalSec != nil {
		out.MetricIntervalSec = *ov.MetricIntervalSec
	}
	if ov.RefreshIntervalSec != nil {
		out.RefreshIntervalSec = *ov.RefreshIntervalSec
	}
	if ov.ServiceProbeSec != nil {
		out.ServiceProbeSec = *ov.ServiceProbeSec
	}
	if ov.RetentionHours != nil {
		out.RetentionHours = *ov.RetentionHours
	}
	if ov.MaxConcurrentJobs != nil {
		out.MaxConcurrentJobs = *ov.MaxConcurrentJobs
	}
	if ov.UIMotion != nil {
		out.UIMotion = *ov.UIMotion
	}
	return out
}

func validateOverrides(ov ProfileOverrides) error {
	if ov.MetricIntervalSec != nil && (*ov.MetricIntervalSec < 1 || *ov.MetricIntervalSec > 3600) {
		return apierr.BadRequest("invalid_override", "metricIntervalSec must be between 1 and 3600")
	}
	if ov.RefreshIntervalSec != nil && (*ov.RefreshIntervalSec < 1 || *ov.RefreshIntervalSec > 3600) {
		return apierr.BadRequest("invalid_override", "refreshIntervalSec must be between 1 and 3600")
	}
	if ov.ServiceProbeSec != nil && (*ov.ServiceProbeSec < 5 || *ov.ServiceProbeSec > 3600) {
		return apierr.BadRequest("invalid_override", "serviceProbeSec must be between 5 and 3600")
	}
	if ov.RetentionHours != nil && (*ov.RetentionHours < 1 || *ov.RetentionHours > 8760) {
		return apierr.BadRequest("invalid_override", "retentionHours must be between 1 and 8760")
	}
	if ov.MaxConcurrentJobs != nil && (*ov.MaxConcurrentJobs < 1 || *ov.MaxConcurrentJobs > 32) {
		return apierr.BadRequest("invalid_override", "maxConcurrentJobs must be between 1 and 32")
	}
	if ov.UIMotion != nil {
		switch *ov.UIMotion {
		case UIMotionMinimal, UIMotionStandard, UIMotionFull:
		default:
			return apierr.BadRequest("invalid_override", errors.New("uiMotion must be minimal, standard, or full").Error())
		}
	}
	return nil
}

func cloneOverrides(ov ProfileOverrides) ProfileOverrides {
	out := ProfileOverrides{}
	if ov.MetricIntervalSec != nil {
		v := *ov.MetricIntervalSec
		out.MetricIntervalSec = &v
	}
	if ov.RefreshIntervalSec != nil {
		v := *ov.RefreshIntervalSec
		out.RefreshIntervalSec = &v
	}
	if ov.ServiceProbeSec != nil {
		v := *ov.ServiceProbeSec
		out.ServiceProbeSec = &v
	}
	if ov.RetentionHours != nil {
		v := *ov.RetentionHours
		out.RetentionHours = &v
	}
	if ov.MaxConcurrentJobs != nil {
		v := *ov.MaxConcurrentJobs
		out.MaxConcurrentJobs = &v
	}
	if ov.UIMotion != nil {
		v := *ov.UIMotion
		out.UIMotion = &v
	}
	return out
}

func cloneState(st ProfileState) ProfileState {
	out := st
	out.Overrides = cloneOverrides(st.Overrides)
	out.Presets = AllPresets()
	return out
}
