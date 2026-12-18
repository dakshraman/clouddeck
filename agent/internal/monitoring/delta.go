package monitoring

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	// cachedSampleTTL is how long a collected live Snapshot is reused across
	// concurrent viewers before re-probing /proc.
	cachedSampleTTL = 5 * time.Second

	// clockShiftGrace allows minor monotonic/wall-clock jitter before forcing a
	// cursor reset.
	clockShiftGrace = 5 * time.Second

	cursorVersion = "v1"
)

// DeltaSnapshot is a bandwidth-efficient telemetry payload that returns either
// the full range history (on initial load or cursor reset) or only new
// MetricPoint deltas since the supplied cursor.
type DeltaSnapshot struct {
	Range                 TimeRange        `json:"range"`
	CollectedAt           time.Time        `json:"collectedAt"`
	Hostname              string           `json:"hostname"`
	OS                    string           `json:"os"`
	Kernel                string           `json:"kernel"`
	UptimeSeconds         uint64           `json:"uptimeSeconds"`
	CPU                   CPUStats         `json:"cpu"`
	Memory                MemoryBreakdown  `json:"memory"`
	Network               NetworkStats     `json:"network"`
	DiskIO                DiskIOStats      `json:"diskIo"`
	GPUs                  []GPUStat        `json:"gpus"`
	Hardware              []HardwareSensor `json:"hardware"`
	History               []MetricPoint    `json:"history"`
	NextCursor            string           `json:"nextCursor"`
	ResetRequired         bool             `json:"resetRequired"`
	SampleIntervalSeconds int              `json:"sampleIntervalSeconds"`
	IsDelta               bool             `json:"isDelta"`
}

type collectCall struct {
	done chan struct{}
	snap Snapshot
}

type deltaState struct {
	mu           sync.Mutex
	lastSample   *Snapshot
	lastSampleAt time.Time
	inFlight     *collectCall
	collectCount atomic.Int64
}

var (
	deltaRegistryMu sync.Mutex
	deltaRegistry   = make(map[*Service]*deltaState)
)

func (s *Service) getDeltaState() *deltaState {
	deltaRegistryMu.Lock()
	defer deltaRegistryMu.Unlock()
	if st, ok := deltaRegistry[s]; ok {
		return st
	}
	st := &deltaState{}
	deltaRegistry[s] = st
	return st
}

// collectCountForTest returns how many times this Service invoked the underlying
// platformCollector through SnapshotSince.
func (s *Service) collectCountForTest() int64 {
	return s.getDeltaState().collectCount.Load()
}

// cachedOrCollectSnapshot returns a fresh (< 5s) cached Snapshot if available,
// coalescing concurrent callers so only one /proc probe runs at a time.
func (s *Service) cachedOrCollectSnapshot(ctx context.Context) Snapshot {
	st := s.getDeltaState()

	for {
		st.mu.Lock()
		if st.lastSample != nil && time.Since(st.lastSampleAt) < cachedSampleTTL {
			snap := *st.lastSample
			st.mu.Unlock()
			return snap
		}
		if st.inFlight != nil {
			call := st.inFlight
			st.mu.Unlock()
			select {
			case <-call.done:
				return call.snap
			case <-ctx.Done():
				// Context cancelled while waiting; return whatever we have if any.
				st.mu.Lock()
				if st.lastSample != nil {
					snap := *st.lastSample
					st.mu.Unlock()
					return snap
				}
				st.mu.Unlock()
				return call.snap
			}
		}

		call := &collectCall{done: make(chan struct{})}
		st.inFlight = call
		st.mu.Unlock()

		snap := s.collector.collect()
		st.collectCount.Add(1)

		// Record live sample if no recent sample exists within the last 5 seconds.
		s.mu.Lock()
		needRecord := len(s.highRes) == 0 || snap.CollectedAt.Sub(s.highRes[len(s.highRes)-1].Timestamp) >= cachedSampleTTL
		s.mu.Unlock()
		if needRecord {
			s.RecordPoint(pointFromSnapshot(snap))
		}

		st.mu.Lock()
		snapCopy := snap
		st.lastSample = &snapCopy
		st.lastSampleAt = time.Now().UTC()
		call.snap = snap
		st.inFlight = nil
		close(call.done)
		st.mu.Unlock()

		return snap
	}
}

// SnapshotSince returns a DeltaSnapshot for the requested range and cursor.
// When cursor is empty or expired/invalid (e.g. outside retention window, ring
// buffer evicted, or clock shifted), ResetRequired is set and full history for
// the range is returned. Otherwise, only MetricPoints strictly newer than the
// cursor are returned.
func (s *Service) SnapshotSince(ctx context.Context, rangeStr string, cursor string) DeltaSnapshot {
	r := ParseTimeRange(rangeStr)
	snap := s.cachedOrCollectSnapshot(ctx)

	s.mu.Lock()
	interval := s.sampleInterval
	s.mu.Unlock()
	if interval <= 0 {
		interval = defaultSampleInterval
	}
	sampleIntervalSec := int(interval.Seconds())
	if sampleIntervalSec < 1 {
		sampleIntervalSec = 1
	}

	fullHistory := s.HistoryForRange(r)
	if fullHistory == nil {
		fullHistory = []MetricPoint{}
	}

	now := snap.CollectedAt
	if now.IsZero() {
		now = time.Now().UTC()
	}
	cutoff := now.Add(-rangeDuration(r))

	var (
		points        []MetricPoint
		resetRequired bool
		isDelta       bool
	)

	trimmedCursor := strings.TrimSpace(cursor)
	if trimmedCursor == "" {
		points = fullHistory
	} else {
		curRange, curTime, ok := decodeCursor(trimmedCursor)
		if !ok || curRange != r || curTime.After(now.Add(clockShiftGrace)) || curTime.Before(cutoff) || s.cursorEvicted(r, curTime) {
			resetRequired = true
			points = fullHistory
		} else {
			isDelta = true
			points = make([]MetricPoint, 0)
			for _, pt := range fullHistory {
				if pt.Timestamp.After(curTime) {
					points = append(points, pt)
				}
			}
		}
	}

	nextCursor := encodeCursor(r, now)
	if len(points) > 0 {
		nextCursor = encodeCursor(r, points[len(points)-1].Timestamp)
	} else if len(fullHistory) > 0 {
		nextCursor = encodeCursor(r, fullHistory[len(fullHistory)-1].Timestamp)
	}

	return DeltaSnapshot{
		Range:                 r,
		CollectedAt:           snap.CollectedAt,
		Hostname:              snap.Hostname,
		OS:                    snap.OS,
		Kernel:                snap.Kernel,
		UptimeSeconds:         snap.UptimeSeconds,
		CPU:                   snap.CPU,
		Memory:                snap.Memory,
		Network:               snap.Network,
		DiskIO:                snap.DiskIO,
		GPUs:                  snap.GPUs,
		Hardware:              snap.Hardware,
		History:               points,
		NextCursor:            nextCursor,
		ResetRequired:         resetRequired,
		SampleIntervalSeconds: sampleIntervalSec,
		IsDelta:               isDelta,
	}
}

func (s *Service) cursorEvicted(r TimeRange, curTime time.Time) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	var (
		src    []MetricPoint
		maxCap int
	)
	switch r {
	case Range6h, Range24h:
		src = s.mediumRes
		maxCap = maxMediumResPoints
	case Range7d, Range30d:
		src = s.longRes
		maxCap = maxLongResPoints
	default:
		src = s.highRes
		maxCap = maxHighResPoints
	}

	return len(src) >= maxCap && src[0].Timestamp.After(curTime)
}

func encodeCursor(r TimeRange, ts time.Time) string {
	return fmt.Sprintf("%s|%s|%d", cursorVersion, r, ts.UTC().UnixNano())
}

func decodeCursor(raw string) (TimeRange, time.Time, bool) {
	parts := strings.Split(raw, "|")
	if len(parts) != 3 || parts[0] != cursorVersion {
		return "", time.Time{}, false
	}
	parsedRange := ParseTimeRange(parts[1])
	if string(parsedRange) != parts[1] {
		return "", time.Time{}, false
	}
	ns, err := strconv.ParseInt(parts[2], 10, 64)
	if err != nil || ns <= 0 {
		return "", time.Time{}, false
	}
	return parsedRange, time.Unix(0, ns).UTC(), true
}

// CompactPersist writes a compact, retention-pruned snapshot of historical
// telemetry to statePath using an atomic temp-file + fsync + rename sequence,
// preserving a .bak backup of the last valid statePath before overwriting.
func (s *Service) CompactPersist() error {
	if s.statePath == "" {
		return nil
	}

	now := time.Now().UTC()
	s.mu.Lock()
	st := persistedHistory{
		HighRes:        prunePointsAfter(s.highRes, now.Add(-rangeDuration(Range1h))),
		MediumRes:      prunePointsAfter(s.mediumRes, now.Add(-rangeDuration(Range24h))),
		LongRes:        prunePointsAfter(s.longRes, now.Add(-rangeDuration(Range30d))),
		ServiceHistory: append([]ServiceHistoryEvent(nil), s.serviceHistory...),
	}
	s.mu.Unlock()

	if err := os.MkdirAll(filepath.Dir(s.statePath), 0o755); err != nil {
		return fmt.Errorf("create monitoring state dir: %w", err)
	}

	data, err := json.Marshal(st)
	if err != nil {
		return fmt.Errorf("marshal monitoring history: %w", err)
	}

	// Preserve existing valid primary file as .bak before replacing it.
	if err := backupValidHistory(s.statePath, s.statePath+".bak"); err != nil {
		return fmt.Errorf("backup monitoring history: %w", err)
	}

	if err := writeFileAtomic(s.statePath, data, 0o600); err != nil {
		return fmt.Errorf("persist monitoring history: %w", err)
	}
	return nil
}

// RecoverHistory loads monitoring_history.json, falling back to
// monitoring_history.json.bak when the primary file is corrupt or truncated.
// When recovery succeeds from .bak, the primary file is healed atomically.
func (s *Service) RecoverHistory() error {
	if s.statePath == "" {
		return nil
	}

	st, primaryErr := readAndValidateHistory(s.statePath)
	if primaryErr == nil {
		s.applyPersistedHistory(st)
		return nil
	}

	bakPath := s.statePath + ".bak"
	bakState, bakErr := readAndValidateHistory(bakPath)
	if bakErr != nil {
		if errors.Is(primaryErr, os.ErrNotExist) && errors.Is(bakErr, os.ErrNotExist) {
			return nil
		}
		return fmt.Errorf("primary history invalid (%v) and backup recovery failed (%w)", primaryErr, bakErr)
	}

	s.applyPersistedHistory(bakState)

	// Heal the corrupt primary file from the valid backup.
	if data, err := json.Marshal(bakState); err == nil {
		_ = writeFileAtomic(s.statePath, data, 0o600)
	}
	return nil
}

func (s *Service) applyPersistedHistory(st persistedHistory) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.highRes = st.HighRes
	s.mediumRes = st.MediumRes
	s.longRes = st.LongRes
	s.serviceHistory = st.ServiceHistory
	if len(s.mediumRes) > 0 {
		s.lastMedBucket = s.mediumRes[len(s.mediumRes)-1].Timestamp.Truncate(150 * time.Second)
	}
	if len(s.longRes) > 0 {
		s.lastLongBucket = s.longRes[len(s.longRes)-1].Timestamp.Truncate(time.Hour)
	}
}

func prunePointsAfter(pts []MetricPoint, cutoff time.Time) []MetricPoint {
	if len(pts) == 0 {
		return nil
	}
	out := make([]MetricPoint, 0, len(pts))
	for _, pt := range pts {
		if !pt.Timestamp.Before(cutoff) {
			out = append(out, pt)
		}
	}
	return out
}

func readAndValidateHistory(path string) (persistedHistory, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return persistedHistory{}, err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return persistedHistory{}, errors.New("empty history file")
	}
	var st persistedHistory
	if err := json.Unmarshal(raw, &st); err != nil {
		return persistedHistory{}, err
	}
	return st, nil
}

func backupValidHistory(srcPath, bakPath string) error {
	raw, err := os.ReadFile(srcPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	var st persistedHistory
	if err := json.Unmarshal(raw, &st); err != nil {
		// Do not overwrite an existing good .bak with a corrupt primary file.
		return nil
	}
	return writeFileAtomic(bakPath, raw, 0o600)
}

func writeFileAtomic(targetPath string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(targetPath)
	tmpFile, err := os.CreateTemp(dir, filepath.Base(targetPath)+".tmp.*")
	if err != nil {
		return err
	}
	tmpPath := tmpFile.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpPath)
		}
	}()

	if err := tmpFile.Chmod(perm); err != nil {
		_ = tmpFile.Close()
		return err
	}
	n, err := tmpFile.Write(data)
	if err != nil {
		_ = tmpFile.Close()
		return err
	}
	if n != len(data) {
		_ = tmpFile.Close()
		return io.ErrShortWrite
	}
	if err := tmpFile.Sync(); err != nil {
		_ = tmpFile.Close()
		return err
	}
	if err := tmpFile.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmpPath, targetPath); err != nil {
		return err
	}
	cleanup = false
	return nil
}
