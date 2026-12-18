// Package configops provides configuration revision history with secret redaction,
// protected snapshots, conflict-checked rollback, and scoped maintenance windows
// with automatic expiry across agent restarts.
package configops

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
)

const (
	maxRevisionRetention = 500
	defaultListLimit     = 50
	maxListLimit         = 500
	maxMaintenanceDur    = 7 * 24 * time.Hour
	redactedPlaceholder  = "[REDACTED]"
)

// ConfigRevision records a single configuration change and its rollback metadata.
type ConfigRevision struct {
	ID            string     `json:"id"`
	Timestamp     time.Time  `json:"timestamp"`
	Actor         string     `json:"actor"`
	Resource      string     `json:"resource"`
	Summary       string     `json:"summary"`
	RedactedDiff  string     `json:"redactedDiff"`
	SnapshotPath  string     `json:"snapshotPath,omitempty"`
	SnapshotHash  string     `json:"snapshotHash,omitempty"`
	Outcome       string     `json:"outcome"`
	RolledBack    bool       `json:"rolledBack"`
	RolledBackAt  *time.Time `json:"rolledBackAt,omitempty"`
	RollbackRevID string     `json:"rollbackRevId,omitempty"`
}

// RollbackPreview describes whether a revision can be safely rolled back.
type RollbackPreview struct {
	Revision             ConfigRevision   `json:"revision"`
	CanRollback          bool             `json:"canRollback"`
	HasConflict          bool             `json:"hasConflict"`
	ConflictReason       string           `json:"conflictReason,omitempty"`
	ConflictingRevisions []ConfigRevision `json:"conflictingRevisions,omitempty"`
	SnapshotAvailable    bool             `json:"snapshotAvailable"`
}

// RollbackResult is returned when a rollback completes.
type RollbackResult struct {
	RolledBackRevision ConfigRevision `json:"rolledBackRevision"`
	NewRevision        ConfigRevision `json:"newRevision"`
	RestoredBytes      int            `json:"restoredBytes"`
}

// MaintenanceWindow represents a scoped maintenance window.
type MaintenanceWindow struct {
	ID             string     `json:"id"`
	Scope          string     `json:"scope"`
	Reason         string     `json:"reason"`
	StartedAt      time.Time  `json:"startedAt"`
	ExpiresAt      time.Time  `json:"expiresAt"`
	Active         bool       `json:"active"`
	SuppressAlerts bool       `json:"suppressAlerts"`
	CreatedBy      string     `json:"createdBy,omitempty"`
	CancelledAt    *time.Time `json:"cancelledAt,omitempty"`
}

// RestoreFunc is an optional callback invoked during Rollback to apply a
// snapshot back to the target resource.
type RestoreFunc func(ctx context.Context, rev ConfigRevision, snapshot []byte) error

// Service manages configuration history and maintenance windows.
type Service struct {
	mu           sync.Mutex
	stateDir     string
	snapshotsDir string
	revFile      string
	maintFile    string
	audit        *audit.Log
	now          func() time.Time
	restoreFn    RestoreFunc
}

// New creates a configops Service backed by cfg.StateDir.
func New(cfg config.Config, auditLog *audit.Log) *Service {
	stateDir := strings.TrimSpace(cfg.StateDir)
	if stateDir == "" {
		stateDir = filepath.Join(os.TempDir(), "clouddeck-state")
	}
	base := filepath.Join(stateDir, "configops")
	return &Service{
		stateDir:     base,
		snapshotsDir: filepath.Join(base, "snapshots"),
		revFile:      filepath.Join(base, "revisions.json"),
		maintFile:    filepath.Join(base, "maintenance.json"),
		audit:        auditLog,
		now:          func() time.Time { return time.Now().UTC() },
	}
}

// SetRestoreFunc registers a callback used by Rollback to restore snapshot bytes.
func (s *Service) SetRestoreFunc(fn RestoreFunc) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.restoreFn = fn
}

// RecordRevision persists a configuration change with a redacted diff and optional snapshot.
func (s *Service) RecordRevision(actor, resource, summary, rawDiff string, snapshot []byte, outcome string) (ConfigRevision, error) {
	resource = strings.TrimSpace(resource)
	if resource == "" {
		return ConfigRevision{}, apierr.BadRequest("invalid_resource", "resource is required")
	}
	actor = strings.TrimSpace(actor)
	if actor == "" {
		actor = "system"
	}
	summary = strings.TrimSpace(summary)
	if summary == "" {
		summary = "Configuration update"
	}
	outcome = strings.TrimSpace(outcome)
	if outcome == "" {
		outcome = "applied"
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.ensureDirsLocked(); err != nil {
		return ConfigRevision{}, err
	}

	ts := s.now()
	id := newID("rev", ts)
	rev := ConfigRevision{
		ID:           id,
		Timestamp:    ts,
		Actor:        actor,
		Resource:     resource,
		Summary:      summary,
		RedactedDiff: RedactDiff(rawDiff),
		Outcome:      outcome,
	}

	if len(snapshot) > 0 {
		snapPath := filepath.Join(s.snapshotsDir, id+".snap")
		if err := writeFileAtomic(snapPath, snapshot, 0o600); err != nil {
			return ConfigRevision{}, fmt.Errorf("write snapshot: %w", err)
		}
		sum := sha256.Sum256(snapshot)
		rev.SnapshotPath = snapPath
		rev.SnapshotHash = hex.EncodeToString(sum[:])
	}

	revs, err := s.loadRevisionsLocked()
	if err != nil {
		return ConfigRevision{}, err
	}
	revs = append(revs, rev)
	if len(revs) > maxRevisionRetention {
		revs = revs[len(revs)-maxRevisionRetention:]
	}
	if err := s.saveRevisionsLocked(revs); err != nil {
		return ConfigRevision{}, err
	}

	s.recordAudit("configops.revision.record", map[string]any{
		"id":       rev.ID,
		"actor":    rev.Actor,
		"resource": rev.Resource,
		"outcome":  rev.Outcome,
	}, audit.ResultAccepted, "")

	return rev, nil
}

// ListRevisions returns up to limit revisions in newest-first order.
func (s *Service) ListRevisions(limit int) ([]ConfigRevision, error) {
	if limit <= 0 {
		limit = defaultListLimit
	} else if limit > maxListLimit {
		limit = maxListLimit
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	revs, err := s.loadRevisionsLocked()
	if err != nil {
		return nil, err
	}
	out := make([]ConfigRevision, 0, min(limit, len(revs)))
	for i := len(revs) - 1; i >= 0 && len(out) < limit; i-- {
		out = append(out, revs[i])
	}
	return out, nil
}

// PreviewRollback inspects a revision for rollback readiness and newer conflicting edits
// on the same resource.
func (s *Service) PreviewRollback(id string) (RollbackPreview, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return RollbackPreview{}, apierr.BadRequest("invalid_id", "revision id is required")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	revs, err := s.loadRevisionsLocked()
	if err != nil {
		return RollbackPreview{}, err
	}
	return s.previewRollbackLocked(revs, id)
}

func (s *Service) previewRollbackLocked(revs []ConfigRevision, id string) (RollbackPreview, error) {
	idx := -1
	for i := range revs {
		if revs[i].ID == id {
			idx = i
			break
		}
	}
	if idx < 0 {
		return RollbackPreview{}, apierr.NotFound("revision_not_found", fmt.Sprintf("revision %q not found", id))
	}

	rev := revs[idx]
	preview := RollbackPreview{
		Revision:          rev,
		SnapshotAvailable: snapshotReadable(rev.SnapshotPath),
	}

	if rev.RolledBack {
		preview.HasConflict = true
		preview.ConflictReason = "revision has already been rolled back"
		return preview, nil
	}

	// Check for newer non-rolled-back edits on the same resource.
	var conflicts []ConfigRevision
	for i := idx + 1; i < len(revs); i++ {
		other := revs[i]
		if other.Resource == rev.Resource && !other.RolledBack && other.Outcome != "rolled_back" {
			conflicts = append(conflicts, other)
		}
	}
	if len(conflicts) > 0 {
		preview.HasConflict = true
		preview.ConflictingRevisions = conflicts
		preview.ConflictReason = fmt.Sprintf("%d newer revision(s) exist for resource %q", len(conflicts), rev.Resource)
		return preview, nil
	}

	if !preview.SnapshotAvailable {
		preview.ConflictReason = "no snapshot is available for this revision"
		return preview, nil
	}

	preview.CanRollback = true
	return preview, nil
}

// Rollback restores a revision's snapshot after verifying there are no newer
// conflicting edits on the same resource.
func (s *Service) Rollback(ctx context.Context, id string) (RollbackResult, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return RollbackResult{}, apierr.BadRequest("invalid_id", "revision id is required")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	revs, err := s.loadRevisionsLocked()
	if err != nil {
		return RollbackResult{}, err
	}

	preview, err := s.previewRollbackLocked(revs, id)
	if err != nil {
		return RollbackResult{}, err
	}
	if preview.Revision.RolledBack {
		s.recordAudit("configops.revision.rollback", map[string]any{"id": id}, audit.ResultRejected, preview.ConflictReason)
		return RollbackResult{}, apierr.Conflict("already_rolled_back", preview.ConflictReason)
	}
	if len(preview.ConflictingRevisions) > 0 {
		s.recordAudit("configops.revision.rollback", map[string]any{
			"id":        id,
			"resource":  preview.Revision.Resource,
			"conflicts": len(preview.ConflictingRevisions),
		}, audit.ResultRejected, preview.ConflictReason)
		return RollbackResult{}, apierr.Conflict("rollback_conflict", preview.ConflictReason)
	}
	if !preview.SnapshotAvailable {
		s.recordAudit("configops.revision.rollback", map[string]any{"id": id}, audit.ResultRejected, preview.ConflictReason)
		return RollbackResult{}, apierr.BadRequest("no_snapshot", preview.ConflictReason)
	}

	snapshot, err := os.ReadFile(preview.Revision.SnapshotPath)
	if err != nil {
		return RollbackResult{}, fmt.Errorf("read snapshot: %w", err)
	}

	if s.restoreFn != nil {
		if err := s.restoreFn(ctx, preview.Revision, snapshot); err != nil {
			s.recordAudit("configops.revision.rollback", map[string]any{
				"id":       id,
				"resource": preview.Revision.Resource,
			}, audit.ResultRejected, err.Error())
			return RollbackResult{}, fmt.Errorf("restore snapshot: %w", err)
		}
	}

	now := s.now()
	newRev := ConfigRevision{
		ID:           newID("rev", now),
		Timestamp:    now,
		Actor:        preview.Revision.Actor,
		Resource:     preview.Revision.Resource,
		Summary:      fmt.Sprintf("Rollback to %s", preview.Revision.ID),
		RedactedDiff: fmt.Sprintf("Rolled back %s to snapshot %s", preview.Revision.Resource, preview.Revision.ID),
		SnapshotPath: preview.Revision.SnapshotPath,
		SnapshotHash: preview.Revision.SnapshotHash,
		Outcome:      "rolled_back",
	}

	var updatedRev ConfigRevision
	for i := range revs {
		if revs[i].ID == id {
			revs[i].RolledBack = true
			revs[i].RolledBackAt = &now
			revs[i].RollbackRevID = newRev.ID
			updatedRev = revs[i]
			break
		}
	}
	revs = append(revs, newRev)
	if len(revs) > maxRevisionRetention {
		revs = revs[len(revs)-maxRevisionRetention:]
	}
	if err := s.saveRevisionsLocked(revs); err != nil {
		return RollbackResult{}, err
	}

	s.recordAudit("configops.revision.rollback", map[string]any{
		"id":            id,
		"newRevisionId": newRev.ID,
		"resource":      updatedRev.Resource,
	}, audit.ResultAccepted, "")

	return RollbackResult{
		RolledBackRevision: updatedRev,
		NewRevision:        newRev,
		RestoredBytes:      len(snapshot),
	}, nil
}

// StartMaintenance creates and persists a scoped maintenance window.
func (s *Service) StartMaintenance(scope, reason string, duration time.Duration, suppressAlerts bool, createdBy string) (MaintenanceWindow, error) {
	if duration <= 0 {
		return MaintenanceWindow{}, apierr.BadRequest("invalid_duration", "maintenance duration must be greater than zero")
	}
	if duration > maxMaintenanceDur {
		return MaintenanceWindow{}, apierr.BadRequest("invalid_duration", "maintenance duration exceeds maximum of 7 days")
	}
	scope = strings.TrimSpace(scope)
	if scope == "" {
		scope = "all"
	}
	reason = strings.TrimSpace(reason)
	if reason == "" {
		reason = "Scheduled maintenance"
	}
	createdBy = strings.TrimSpace(createdBy)
	if createdBy == "" {
		createdBy = "admin"
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if err := s.ensureDirsLocked(); err != nil {
		return MaintenanceWindow{}, err
	}

	windows, _, err := s.loadAndExpireMaintenanceLocked()
	if err != nil {
		return MaintenanceWindow{}, err
	}

	now := s.now()
	win := MaintenanceWindow{
		ID:             newID("maint", now),
		Scope:          scope,
		Reason:         reason,
		StartedAt:      now,
		ExpiresAt:      now.Add(duration),
		Active:         true,
		SuppressAlerts: suppressAlerts,
		CreatedBy:      createdBy,
	}
	windows = append(windows, win)
	if err := s.saveMaintenanceLocked(windows); err != nil {
		return MaintenanceWindow{}, err
	}

	s.recordAudit("configops.maintenance.start", map[string]any{
		"id":             win.ID,
		"scope":          win.Scope,
		"reason":         win.Reason,
		"expiresAt":      win.ExpiresAt,
		"suppressAlerts": win.SuppressAlerts,
		"createdBy":      win.CreatedBy,
	}, audit.ResultAccepted, "")

	return win, nil
}

// CancelMaintenance cancels an active maintenance window by ID.
func (s *Service) CancelMaintenance(id string) (MaintenanceWindow, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return MaintenanceWindow{}, apierr.BadRequest("invalid_id", "maintenance window id is required")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	windows, _, err := s.loadAndExpireMaintenanceLocked()
	if err != nil {
		return MaintenanceWindow{}, err
	}

	now := s.now()
	for i := range windows {
		if windows[i].ID == id {
			windows[i].Active = false
			windows[i].CancelledAt = &now
			if err := s.saveMaintenanceLocked(windows); err != nil {
				return MaintenanceWindow{}, err
			}
			s.recordAudit("configops.maintenance.cancel", map[string]any{
				"id":    id,
				"scope": windows[i].Scope,
			}, audit.ResultAccepted, "")
			return windows[i], nil
		}
	}

	return MaintenanceWindow{}, apierr.NotFound("maintenance_not_found", fmt.Sprintf("maintenance window %q not found", id))
}

// ActiveMaintenance returns all currently active maintenance windows after
// automatically expiring any windows whose ExpiresAt has passed.
func (s *Service) ActiveMaintenance() ([]MaintenanceWindow, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	windows, _, err := s.loadAndExpireMaintenanceLocked()
	if err != nil {
		return nil, err
	}

	active := make([]MaintenanceWindow, 0)
	for _, w := range windows {
		if w.Active {
			active = append(active, w)
		}
	}
	sort.Slice(active, func(i, j int) bool {
		return active[i].StartedAt.After(active[j].StartedAt)
	})
	return active, nil
}

// ListMaintenance returns all recorded maintenance windows (newest first) after
// expiring any stale windows.
func (s *Service) ListMaintenance() ([]MaintenanceWindow, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	windows, _, err := s.loadAndExpireMaintenanceLocked()
	if err != nil {
		return nil, err
	}

	out := make([]MaintenanceWindow, len(windows))
	copy(out, windows)
	sort.Slice(out, func(i, j int) bool {
		return out[i].StartedAt.After(out[j].StartedAt)
	})
	return out, nil
}

// ShouldSuppressAlerts reports whether an active maintenance window suppresses
// alerts for the given scope (matching "all" or exact scope).
func (s *Service) ShouldSuppressAlerts(scope string) bool {
	active, err := s.ActiveMaintenance()
	if err != nil {
		return false
	}
	scope = strings.TrimSpace(scope)
	for _, w := range active {
		if !w.SuppressAlerts {
			continue
		}
		if w.Scope == "all" || (scope != "" && w.Scope == scope) {
			return true
		}
	}
	return false
}

// AuditSuppressedEvent records an alert or automated recovery action that was
// suppressed due to an active maintenance window.
func (s *Service) AuditSuppressedEvent(event, scope string) {
	s.recordAudit("configops.maintenance.suppressed", map[string]any{
		"event": event,
		"scope": scope,
	}, audit.ResultAccepted, "")
}

func (s *Service) loadAndExpireMaintenanceLocked() ([]MaintenanceWindow, bool, error) {
	windows, err := s.loadMaintenanceLocked()
	if err != nil {
		return nil, false, err
	}
	now := s.now()
	changed := false
	for i := range windows {
		if windows[i].Active && !now.Before(windows[i].ExpiresAt) {
			windows[i].Active = false
			changed = true
			s.recordAudit("configops.maintenance.expired", map[string]any{
				"id":        windows[i].ID,
				"scope":     windows[i].Scope,
				"expiresAt": windows[i].ExpiresAt,
			}, audit.ResultAccepted, "")
		}
	}
	if changed {
		if err := s.ensureDirsLocked(); err != nil {
			return nil, false, err
		}
		if err := s.saveMaintenanceLocked(windows); err != nil {
			return nil, false, err
		}
	}
	return windows, changed, nil
}

func (s *Service) ensureDirsLocked() error {
	if err := os.MkdirAll(s.snapshotsDir, 0o700); err != nil {
		return fmt.Errorf("create configops dirs: %w", err)
	}
	return nil
}

func (s *Service) loadRevisionsLocked() ([]ConfigRevision, error) {
	return loadJSONSlice[ConfigRevision](s.revFile)
}

func (s *Service) saveRevisionsLocked(revs []ConfigRevision) error {
	return saveJSONSlice(s.revFile, revs)
}

func (s *Service) loadMaintenanceLocked() ([]MaintenanceWindow, error) {
	return loadJSONSlice[MaintenanceWindow](s.maintFile)
}

func (s *Service) saveMaintenanceLocked(windows []MaintenanceWindow) error {
	return saveJSONSlice(s.maintFile, windows)
}

func (s *Service) recordAudit(action string, params map[string]any, result, errMsg string) {
	if s.audit == nil {
		return
	}
	_ = s.audit.Append(audit.Record{
		TS:     s.now().Truncate(time.Second),
		Action: action,
		Params: params,
		Result: result,
		Error:  errMsg,
	})
}

func loadJSONSlice[T any](path string) ([]T, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []T{}, nil
		}
		return nil, fmt.Errorf("read %s: %w", filepath.Base(path), err)
	}
	if len(strings.TrimSpace(string(data))) == 0 {
		return []T{}, nil
	}
	var out []T
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, fmt.Errorf("decode %s: %w", filepath.Base(path), err)
	}
	return out, nil
}

func saveJSONSlice[T any](path string, items []T) error {
	data, err := json.MarshalIndent(items, "", "  ")
	if err != nil {
		return fmt.Errorf("encode %s: %w", filepath.Base(path), err)
	}
	return writeFileAtomic(path, append(data, '\n'), 0o600)
}

func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpPath := tmp.Name()
	defer func() {
		_ = os.Remove(tmpPath)
	}()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Chmod(perm); err != nil {
		_ = tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmpPath, path)
}

func snapshotReadable(path string) bool {
	if strings.TrimSpace(path) == "" {
		return false
	}
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func newID(prefix string, ts time.Time) string {
	var b [4]byte
	_, _ = rand.Read(b[:])
	return fmt.Sprintf("%s-%s-%s", prefix, ts.UTC().Format("20060102T150405"), hex.EncodeToString(b[:]))
}

var (
	pemBlockRe = regexp.MustCompile(`(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----`)
	urlCredRe  = regexp.MustCompile(`([a-zA-Z][a-zA-Z0-9+.-]*://[^:/\s]+):([^@\s]+)@`)
	bearerRe   = regexp.MustCompile(`(?i)\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+`)
	kvSecretRe = regexp.MustCompile(`(?i)(["']?[a-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|auth[_-]?token|access[_-]?key|private[_-]?key|client[_-]?secret|credential|dsn|connection[_-]?string)[a-z0-9_.-]*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)`)
)

// RedactDiff removes passwords, tokens, API keys, private keys, and URL credentials
// from a configuration diff before it is persisted or returned to callers.
func RedactDiff(diff string) string {
	if diff == "" {
		return ""
	}
	out := pemBlockRe.ReplaceAllString(diff, "[REDACTED PRIVATE KEY]")
	out = urlCredRe.ReplaceAllString(out, "${1}:"+redactedPlaceholder+"@")
	out = bearerRe.ReplaceAllString(out, "${1} "+redactedPlaceholder)
	out = kvSecretRe.ReplaceAllStringFunc(out, func(match string) string {
		loc := kvSecretRe.FindStringSubmatchIndex(match)
		if len(loc) < 4 {
			return redactedPlaceholder
		}
		prefix := match[:loc[3]]
		val := match[loc[3]:]
		if strings.HasPrefix(val, `"`) && strings.HasSuffix(val, `"`) {
			return prefix + `"` + redactedPlaceholder + `"`
		}
		if strings.HasPrefix(val, `'`) && strings.HasSuffix(val, `'`) {
			return prefix + `'` + redactedPlaceholder + `'`
		}
		return prefix + redactedPlaceholder
	})
	return out
}
