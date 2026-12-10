// Package audit appends one JSON line per mutation decision to audit.log.
package audit

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Results recorded in the audit trail.
const (
	ResultAccepted = "accepted"
	ResultRejected = "rejected"
)

// Record is one audit log line.
type Record struct {
	TS     time.Time      `json:"ts"`
	Action string         `json:"action"`
	Params map[string]any `json:"params"`
	Result string         `json:"result"`
	Error  string         `json:"error,omitempty"`
}

// Log is an append-only JSONL audit trail.
type Log struct {
	mu   sync.Mutex
	path string
}

// Open prepares the audit log inside stateDir.
func Open(stateDir string) (*Log, error) {
	if err := os.MkdirAll(stateDir, 0o755); err != nil {
		return nil, fmt.Errorf("create state dir: %w", err)
	}
	return &Log{path: filepath.Join(stateDir, "audit.log")}, nil
}

// Append writes one record. It is safe for concurrent use.
func (l *Log) Append(rec Record) error {
	if rec.TS.IsZero() {
		rec.TS = time.Now().UTC().Truncate(time.Second)
	}
	data, err := json.Marshal(rec)
	if err != nil {
		return fmt.Errorf("encode audit record: %w", err)
	}
	data = append(data, '\n')

	l.mu.Lock()
	defer l.mu.Unlock()
	f, err := os.OpenFile(l.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return fmt.Errorf("open audit log: %w", err)
	}
	defer f.Close()
	if _, err := f.Write(data); err != nil {
		return fmt.Errorf("write audit log: %w", err)
	}
	if err := f.Sync(); err != nil {
		return fmt.Errorf("sync audit log: %w", err)
	}
	return nil
}

const (
	defaultReadLimit = 100
	maxReadLimit     = 1000
)

// ReadRecent returns up to limit audit records in newest-first order,
// optionally filtered by actionFilter (case-insensitive substring/prefix)
// and query (case-insensitive text match across action, result, error, and params).
func (l *Log) ReadRecent(limit int, actionFilter, query string) ([]Record, error) {
	if l == nil {
		return []Record{}, nil
	}
	if limit <= 0 {
		limit = defaultReadLimit
	} else if limit > maxReadLimit {
		limit = maxReadLimit
	}

	actionNeedle := strings.ToLower(strings.TrimSpace(actionFilter))
	queryNeedle := strings.ToLower(strings.TrimSpace(query))

	l.mu.Lock()
	f, err := os.Open(l.path)
	if err != nil {
		l.mu.Unlock()
		if errors.Is(err, os.ErrNotExist) {
			return []Record{}, nil
		}
		return nil, fmt.Errorf("open audit log: %w", err)
	}

	var all []Record
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var rec Record
		if err := json.Unmarshal([]byte(line), &rec); err != nil {
			continue
		}
		all = append(all, rec)
	}
	scanErr := scanner.Err()
	_ = f.Close()
	l.mu.Unlock()

	if scanErr != nil {
		return nil, fmt.Errorf("read audit log: %w", scanErr)
	}

	out := make([]Record, 0, min(limit, len(all)))
	for i := len(all) - 1; i >= 0; i-- {
		rec := all[i]
		if !matchesFilter(rec, actionNeedle, queryNeedle) {
			continue
		}
		out = append(out, rec)
		if len(out) >= limit {
			break
		}
	}
	return out, nil
}

func matchesFilter(rec Record, actionNeedle, queryNeedle string) bool {
	if actionNeedle != "" && !strings.Contains(strings.ToLower(rec.Action), actionNeedle) {
		return false
	}
	if queryNeedle == "" {
		return true
	}
	if strings.Contains(strings.ToLower(rec.Action), queryNeedle) ||
		strings.Contains(strings.ToLower(rec.Result), queryNeedle) ||
		strings.Contains(strings.ToLower(rec.Error), queryNeedle) {
		return true
	}
	if len(rec.Params) > 0 {
		if b, err := json.Marshal(rec.Params); err == nil {
			if strings.Contains(strings.ToLower(string(b)), queryNeedle) {
				return true
			}
		}
	}
	return false
}
