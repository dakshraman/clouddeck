package tasks

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/store"
)

const (
	// BulkActionSSLRenew renews TLS certificates for the selected domains.
	BulkActionSSLRenew = "ssl_renew"
	// BulkActionCachePurge purges cached responses for the selected domains.
	BulkActionCachePurge = "cache_purge"
	// BulkActionBackup creates backups for the selected domains.
	BulkActionBackup = "backup"
	// BulkActionGitDeploy triggers a Git deployment for the selected domains.
	BulkActionGitDeploy = "git_deploy"

	// BulkItemStatusQueued indicates an item has not started yet.
	BulkItemStatusQueued = "queued"
	// BulkItemStatusRunning indicates an item is currently executing.
	BulkItemStatusRunning = "running"
	// BulkItemStatusSucceeded indicates an item completed successfully.
	BulkItemStatusSucceeded = "succeeded"
	// BulkItemStatusFailed indicates an item failed during execution.
	BulkItemStatusFailed = "failed"
	// BulkItemStatusRejected indicates an item failed per-target authorization.
	BulkItemStatusRejected = "rejected"
	// BulkItemStatusCanceled indicates an item was canceled before completion.
	BulkItemStatusCanceled = "canceled"

	// BulkJobStatusQueued indicates the bulk job is queued.
	BulkJobStatusQueued = "queued"
	// BulkJobStatusRunning indicates the bulk job is running.
	BulkJobStatusRunning = "running"
	// BulkJobStatusCompleted indicates all items succeeded.
	BulkJobStatusCompleted = "completed"
	// BulkJobStatusPartialFailure indicates at least one item succeeded and at least one failed/rejected/canceled.
	BulkJobStatusPartialFailure = "partial_failure"
	// BulkJobStatusFailed indicates no items succeeded and at least one failed/rejected.
	BulkJobStatusFailed = "failed"
	// BulkJobStatusCanceled indicates the bulk job was canceled before any item succeeded.
	BulkJobStatusCanceled = "canceled"

	defaultBulkConcurrency = 4
	maxBulkConcurrency     = 16

	// DefaultLogSliceLimit bounds the number of log lines returned per StreamTaskLogsSince call.
	DefaultLogSliceLimit = 200
	// MaxLogRetention caps the number of retained log lines per task in the in-memory buffer.
	MaxLogRetention = 1000

	redactedPlaceholder = "[REDACTED]"
)

var (
	// ErrBulkJobNotFound is returned when a bulk job ID does not exist.
	ErrBulkJobNotFound = errors.New("bulk job not found")
	// ErrTaskLogsNotFound is returned when logs for a task ID cannot be found.
	ErrTaskLogsNotFound = errors.New("task not found")
	// ErrInvalidBulkRequest is returned when a bulk job request is invalid.
	ErrInvalidBulkRequest = errors.New("invalid bulk job request")

	pemBlockRe = regexp.MustCompile(`(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?-----END [A-Z0-9 ]*PRIVATE KEY-----`)
	urlCredRe  = regexp.MustCompile(`([a-zA-Z][a-zA-Z0-9+.-]*://[^:/\s]+):([^@\s]+)@`)
	bearerRe   = regexp.MustCompile(`(?i)\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+`)
	kvSecretRe = regexp.MustCompile(`(?i)(["']?[a-z0-9_.-]*(?:password|passwd|secret|token|api[_-]?key|auth[_-]?token|access[_-]?key|private[_-]?key|client[_-]?secret|credential|dsn|connection[_-]?string)[a-z0-9_.-]*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)`)
)

// BulkJobRequest describes a bulk operation across multiple target domains.
type BulkJobRequest struct {
	Action      string   `json:"action"`
	Domains     []string `json:"domains"`
	Concurrency int      `json:"concurrency"`
}

// BulkItemResult records the outcome of a single target domain in a bulk job.
type BulkItemResult struct {
	Domain     string     `json:"domain"`
	Status     string     `json:"status"`
	Error      string     `json:"error,omitempty"`
	Attempt    int        `json:"attempt"`
	StartedAt  *time.Time `json:"startedAt,omitempty"`
	FinishedAt *time.Time `json:"finishedAt,omitempty"`
}

// BulkJobResult summarizes a bulk job execution and all per-target outcomes.
type BulkJobResult struct {
	JobID       string           `json:"jobId"`
	Action      string           `json:"action"`
	Status      string           `json:"status"`
	Concurrency int              `json:"concurrency"`
	Total       int              `json:"total"`
	Succeeded   int              `json:"succeeded"`
	Failed      int              `json:"failed"`
	Rejected    int              `json:"rejected"`
	Canceled    int              `json:"canceled"`
	Pending     int              `json:"pending"`
	CreatedAt   time.Time        `json:"createdAt"`
	FinishedAt  *time.Time       `json:"finishedAt,omitempty"`
	Items       []BulkItemResult `json:"items"`
}

// BulkActionHandler executes a single domain action within a bulk job.
type BulkActionHandler func(ctx context.Context, domain string) error

// TaskLogEntry is one redacted task log line.
type TaskLogEntry struct {
	At      time.Time `json:"at"`
	Level   string    `json:"level"`
	Message string    `json:"message"`
}

// TaskLogSlice is a bounded, redacted slice of task logs starting at Offset.
type TaskLogSlice struct {
	TaskID     string         `json:"taskId"`
	Offset     int            `json:"offset"`
	NextOffset int            `json:"nextOffset"`
	Total      int            `json:"total"`
	Truncated  bool           `json:"truncated"`
	Logs       []TaskLogEntry `json:"logs"`
}

// TaskLogSource resolves a task by ID from an external store or engine.
type TaskLogSource func(taskID string) (store.Task, bool)

type bulkJobRecord struct {
	result  BulkJobResult
	handler BulkActionHandler
}

type taskLogBuffer struct {
	entries []store.LogEntry
	dropped int
}

// BulkManager coordinates bulk jobs, retries, and bounded task log streaming.
type BulkManager struct {
	mu      sync.RWMutex
	jobs    map[string]*bulkJobRecord
	order   []string
	logs    map[string]*taskLogBuffer
	sources []TaskLogSource
}

// NewBulkManager creates an isolated BulkManager instance.
func NewBulkManager() *BulkManager {
	return &BulkManager{
		jobs: make(map[string]*bulkJobRecord),
		logs: make(map[string]*taskLogBuffer),
	}
}

var defaultBulkManager = NewBulkManager()

// RegisterTaskLogSource registers a fallback task lookup source for StreamTaskLogsSince.
func RegisterTaskLogSource(source TaskLogSource) {
	defaultBulkManager.RegisterTaskLogSource(source)
}

// RegisterTaskLogSource registers a fallback task lookup source on m.
func (m *BulkManager) RegisterTaskLogSource(source TaskLogSource) {
	if source == nil {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.sources = append(m.sources, source)
}

// IsSupportedBulkAction reports whether action is a recognized bulk action.
func IsSupportedBulkAction(action string) bool {
	switch strings.TrimSpace(action) {
	case BulkActionSSLRenew, BulkActionCachePurge, BulkActionBackup, BulkActionGitDeploy:
		return true
	default:
		return false
	}
}

// RunBulkJob validates req, enforces per-target authorization against allowedDomains,
// runs authorized targets with bounded concurrency, and returns a partial-failure summary.
func RunBulkJob(ctx context.Context, req BulkJobRequest, allowedDomains []string, handler BulkActionHandler) (BulkJobResult, error) {
	return defaultBulkManager.RunBulkJob(ctx, req, allowedDomains, handler)
}

// RetryFailed retries ONLY items in jobID whose status is "failed", leaving
// succeeded and rejected items untouched.
func RetryFailed(ctx context.Context, jobID string) (BulkJobResult, error) {
	return defaultBulkManager.RetryFailed(ctx, jobID)
}

// GetBulkJob returns a copy of the stored bulk job result by ID.
func GetBulkJob(jobID string) (BulkJobResult, bool) {
	return defaultBulkManager.GetBulkJob(jobID)
}

// ListBulkJobs returns stored bulk jobs, newest first.
func ListBulkJobs() []BulkJobResult {
	return defaultBulkManager.ListBulkJobs()
}

// RecordTaskLog appends a log line for taskID in the default bulk manager log buffer.
func RecordTaskLog(taskID, level, message string) {
	defaultBulkManager.RecordTaskLog(taskID, level, message)
}

// StreamTaskLogsSince returns a bounded, redacted log slice for taskID starting at offset.
func StreamTaskLogsSince(taskID string, offset int) (TaskLogSlice, error) {
	return defaultBulkManager.StreamTaskLogsSince(taskID, offset)
}

// RunBulkJob validates req, enforces per-target authorization against allowedDomains,
// runs authorized targets with bounded concurrency, and returns a partial-failure summary.
func (m *BulkManager) RunBulkJob(ctx context.Context, req BulkJobRequest, allowedDomains []string, handler BulkActionHandler) (BulkJobResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	action := strings.TrimSpace(req.Action)
	if !IsSupportedBulkAction(action) {
		return BulkJobResult{}, fmt.Errorf("%w: unsupported action %q", ErrInvalidBulkRequest, req.Action)
	}
	if handler == nil {
		return BulkJobResult{}, fmt.Errorf("%w: handler is required", ErrInvalidBulkRequest)
	}
	domains := normalizeDomains(req.Domains)
	if len(domains) == 0 {
		return BulkJobResult{}, fmt.Errorf("%w: at least one domain is required", ErrInvalidBulkRequest)
	}
	concurrency := clampConcurrency(req.Concurrency)

	allowedSet, allowAll := buildAllowedDomainSet(allowedDomains)
	now := store.Now()
	jobID := newBulkJobID()

	items := make([]BulkItemResult, len(domains))
	var runnableIndices []int
	for i, domain := range domains {
		if allowAll || allowedSet[domain] {
			items[i] = BulkItemResult{
				Domain: domain,
				Status: BulkItemStatusQueued,
			}
			runnableIndices = append(runnableIndices, i)
		} else {
			items[i] = BulkItemResult{
				Domain: domain,
				Status: BulkItemStatusRejected,
				Error:  "domain is not authorized for this operation",
			}
			m.RecordTaskLog(jobID, "warn", fmt.Sprintf("[%s] rejected: domain not authorized", domain))
		}
	}

	result := BulkJobResult{
		JobID:       jobID,
		Action:      action,
		Status:      BulkJobStatusRunning,
		Concurrency: concurrency,
		CreatedAt:   now,
		Items:       items,
	}
	summarizeBulkJob(&result)

	m.mu.Lock()
	m.jobs[jobID] = &bulkJobRecord{
		result:  cloneBulkJobResult(result),
		handler: handler,
	}
	m.order = append([]string{jobID}, m.order...)
	m.mu.Unlock()

	m.RecordTaskLog(jobID, "info", fmt.Sprintf("started bulk %s across %d domain(s) (concurrency=%d)", action, len(domains), concurrency))

	if len(runnableIndices) > 0 {
		m.executeIndices(ctx, jobID, runnableIndices, concurrency, handler)
	}

	finished := store.Now()
	m.mu.Lock()
	rec := m.jobs[jobID]
	rec.result.FinishedAt = &finished
	summarizeBulkJob(&rec.result)
	finalResult := cloneBulkJobResult(rec.result)
	m.mu.Unlock()

	m.RecordTaskLog(jobID, "info", fmt.Sprintf("finished bulk %s: status=%s succeeded=%d failed=%d rejected=%d", action, finalResult.Status, finalResult.Succeeded, finalResult.Failed, finalResult.Rejected))
	return finalResult, nil
}

// RetryFailed retries ONLY items in jobID whose status is "failed", leaving
// succeeded and rejected items untouched.
func (m *BulkManager) RetryFailed(ctx context.Context, jobID string) (BulkJobResult, error) {
	if ctx == nil {
		ctx = context.Background()
	}

	m.mu.Lock()
	rec, ok := m.jobs[jobID]
	if !ok {
		m.mu.Unlock()
		return BulkJobResult{}, fmt.Errorf("%w: %s", ErrBulkJobNotFound, jobID)
	}
	var retryIndices []int
	for i, item := range rec.result.Items {
		if item.Status == BulkItemStatusFailed {
			retryIndices = append(retryIndices, i)
			rec.result.Items[i].Status = BulkItemStatusQueued
			rec.result.Items[i].Error = ""
		}
	}
	if len(retryIndices) == 0 {
		snapshot := cloneBulkJobResult(rec.result)
		m.mu.Unlock()
		return snapshot, nil
	}
	rec.result.Status = BulkJobStatusRunning
	rec.result.FinishedAt = nil
	summarizeBulkJob(&rec.result)
	concurrency := clampConcurrency(rec.result.Concurrency)
	handler := rec.handler
	m.mu.Unlock()

	m.RecordTaskLog(jobID, "info", fmt.Sprintf("retrying %d failed item(s)", len(retryIndices)))
	m.executeIndices(ctx, jobID, retryIndices, concurrency, handler)

	finished := store.Now()
	m.mu.Lock()
	rec = m.jobs[jobID]
	rec.result.FinishedAt = &finished
	summarizeBulkJob(&rec.result)
	finalResult := cloneBulkJobResult(rec.result)
	m.mu.Unlock()

	m.RecordTaskLog(jobID, "info", fmt.Sprintf("retry complete: status=%s succeeded=%d failed=%d", finalResult.Status, finalResult.Succeeded, finalResult.Failed))
	return finalResult, nil
}

func (m *BulkManager) executeIndices(ctx context.Context, jobID string, indices []int, concurrency int, handler BulkActionHandler) {
	sem := make(chan struct{}, concurrency)
	var wg sync.WaitGroup

	for _, idx := range indices {
		idx := idx
		wg.Add(1)
		go func() {
			defer wg.Done()

			select {
			case sem <- struct{}{}:
				defer func() { <-sem }()
			case <-ctx.Done():
				m.markItemCanceled(jobID, idx, ctx.Err())
				return
			}

			if ctx.Err() != nil {
				m.markItemCanceled(jobID, idx, ctx.Err())
				return
			}

			domain := m.markItemRunning(jobID, idx)
			err := runItemSafely(ctx, domain, handler)
			m.markItemFinished(jobID, idx, domain, err)
		}()
	}

	wg.Wait()
}

func runItemSafely(ctx context.Context, domain string, handler BulkActionHandler) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic: %v", r)
		}
	}()
	return handler(ctx, domain)
}

func (m *BulkManager) markItemRunning(jobID string, idx int) string {
	now := store.Now()
	m.mu.Lock()
	defer m.mu.Unlock()
	rec := m.jobs[jobID]
	item := &rec.result.Items[idx]
	item.Status = BulkItemStatusRunning
	item.Attempt++
	item.Error = ""
	item.StartedAt = &now
	item.FinishedAt = nil
	summarizeBulkJob(&rec.result)
	return item.Domain
}

func (m *BulkManager) markItemCanceled(jobID string, idx int, err error) {
	now := store.Now()
	msg := "canceled"
	if err != nil {
		msg = err.Error()
	}
	m.mu.Lock()
	rec := m.jobs[jobID]
	item := &rec.result.Items[idx]
	item.Status = BulkItemStatusCanceled
	item.Error = msg
	item.FinishedAt = &now
	domain := item.Domain
	summarizeBulkJob(&rec.result)
	m.mu.Unlock()

	m.RecordTaskLog(jobID, "warn", fmt.Sprintf("[%s] canceled: %s", domain, msg))
}

func (m *BulkManager) markItemFinished(jobID string, idx int, domain string, err error) {
	now := store.Now()
	m.mu.Lock()
	rec := m.jobs[jobID]
	item := &rec.result.Items[idx]
	item.FinishedAt = &now
	if err != nil {
		item.Status = BulkItemStatusFailed
		item.Error = err.Error()
	} else {
		item.Status = BulkItemStatusSucceeded
		item.Error = ""
	}
	summarizeBulkJob(&rec.result)
	m.mu.Unlock()

	if err != nil {
		m.RecordTaskLog(jobID, "error", fmt.Sprintf("[%s] failed (attempt %d): %s", domain, item.Attempt, err.Error()))
	} else {
		m.RecordTaskLog(jobID, "info", fmt.Sprintf("[%s] succeeded (attempt %d)", domain, item.Attempt))
	}
}

// GetBulkJob returns a copy of the stored bulk job result by ID.
func (m *BulkManager) GetBulkJob(jobID string) (BulkJobResult, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	rec, ok := m.jobs[jobID]
	if !ok {
		return BulkJobResult{}, false
	}
	return cloneBulkJobResult(rec.result), true
}

// ListBulkJobs returns stored bulk jobs, newest first.
func (m *BulkManager) ListBulkJobs() []BulkJobResult {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]BulkJobResult, 0, len(m.order))
	for _, id := range m.order {
		if rec, ok := m.jobs[id]; ok {
			out = append(out, cloneBulkJobResult(rec.result))
		}
	}
	return out
}

// RecordTaskLog appends a log line to the in-memory bounded log buffer for taskID.
func (m *BulkManager) RecordTaskLog(taskID, level, message string) {
	if strings.TrimSpace(taskID) == "" {
		return
	}
	entry := store.LogEntry{
		At:      store.Now(),
		Level:   level,
		Message: RedactLogLine(message),
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	buf, ok := m.logs[taskID]
	if !ok {
		buf = &taskLogBuffer{}
		m.logs[taskID] = buf
	}
	if len(buf.entries) >= MaxLogRetention {
		buf.entries = buf.entries[1:]
		buf.dropped++
	}
	buf.entries = append(buf.entries, entry)
}

// StreamTaskLogsSince returns a bounded, redacted slice of logs for taskID starting at offset.
func (m *BulkManager) StreamTaskLogsSince(taskID string, offset int) (TaskLogSlice, error) {
	if offset < 0 {
		offset = 0
	}

	m.mu.RLock()
	if buf, ok := m.logs[taskID]; ok {
		slice := sliceEntries(taskID, buf.entries, buf.dropped, offset, DefaultLogSliceLimit)
		m.mu.RUnlock()
		return slice, nil
	}
	sources := append([]TaskLogSource(nil), m.sources...)
	m.mu.RUnlock()

	for _, src := range sources {
		if task, ok := src(taskID); ok {
			return StreamTaskLogsFromTask(task, offset), nil
		}
	}
	return TaskLogSlice{}, fmt.Errorf("%w: %s", ErrTaskLogsNotFound, taskID)
}

// StreamTaskLogsFromTask returns a bounded, redacted log slice from a store.Task.
func StreamTaskLogsFromTask(task store.Task, offset int) TaskLogSlice {
	return sliceEntries(task.ID, task.Logs, 0, offset, DefaultLogSliceLimit)
}

func sliceEntries(taskID string, entries []store.LogEntry, dropped int, offset int, limit int) TaskLogSlice {
	if offset < 0 {
		offset = 0
	}
	if limit <= 0 {
		limit = DefaultLogSliceLimit
	}
	total := dropped + len(entries)
	truncated := dropped > 0 && offset < dropped

	relStart := offset - dropped
	if relStart < 0 {
		relStart = 0
	}
	if relStart > len(entries) {
		relStart = len(entries)
	}
	relEnd := relStart + limit
	if relEnd > len(entries) {
		relEnd = len(entries)
	} else if relEnd < len(entries) {
		truncated = true
	}

	out := make([]TaskLogEntry, 0, relEnd-relStart)
	for _, entry := range entries[relStart:relEnd] {
		out = append(out, TaskLogEntry{
			At:      entry.At,
			Level:   entry.Level,
			Message: RedactLogLine(entry.Message),
		})
	}

	return TaskLogSlice{
		TaskID:     taskID,
		Offset:     offset,
		NextOffset: dropped + relEnd,
		Total:      total,
		Truncated:  truncated,
		Logs:       out,
	}
}

// RedactLogLine masks passwords, tokens, API keys, private keys, and URL credentials
// in log output before returning it to clients.
func RedactLogLine(line string) string {
	if line == "" {
		return ""
	}
	out := pemBlockRe.ReplaceAllString(line, "[REDACTED PRIVATE KEY]")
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

func summarizeBulkJob(job *BulkJobResult) {
	var succeeded, failed, rejected, canceled, pending int
	for _, item := range job.Items {
		switch item.Status {
		case BulkItemStatusSucceeded:
			succeeded++
		case BulkItemStatusFailed:
			failed++
		case BulkItemStatusRejected:
			rejected++
		case BulkItemStatusCanceled:
			canceled++
		case BulkItemStatusQueued, BulkItemStatusRunning:
			pending++
		}
	}
	job.Total = len(job.Items)
	job.Succeeded = succeeded
	job.Failed = failed
	job.Rejected = rejected
	job.Canceled = canceled
	job.Pending = pending

	if pending > 0 {
		job.Status = BulkJobStatusRunning
		return
	}
	if job.Total > 0 && succeeded == job.Total {
		job.Status = BulkJobStatusCompleted
		return
	}
	if succeeded > 0 {
		job.Status = BulkJobStatusPartialFailure
		return
	}
	if canceled > 0 && failed == 0 && rejected == 0 {
		job.Status = BulkJobStatusCanceled
		return
	}
	job.Status = BulkJobStatusFailed
}

func normalizeDomains(raw []string) []string {
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, d := range raw {
		norm := strings.ToLower(strings.TrimSpace(d))
		if norm == "" {
			continue
		}
		if _, exists := seen[norm]; exists {
			continue
		}
		seen[norm] = struct{}{}
		out = append(out, norm)
	}
	return out
}

func buildAllowedDomainSet(allowed []string) (map[string]bool, bool) {
	set := make(map[string]bool, len(allowed))
	for _, d := range allowed {
		norm := strings.ToLower(strings.TrimSpace(d))
		if norm == "" {
			continue
		}
		if norm == "*" {
			return set, true
		}
		set[norm] = true
	}
	return set, false
}

func clampConcurrency(requested int) int {
	if requested <= 0 {
		return defaultBulkConcurrency
	}
	if requested > maxBulkConcurrency {
		return maxBulkConcurrency
	}
	return requested
}

func cloneBulkJobResult(in BulkJobResult) BulkJobResult {
	out := in
	out.Items = make([]BulkItemResult, len(in.Items))
	copy(out.Items, in.Items)
	return out
}

func newBulkJobID() string {
	var buf [4]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return fmt.Sprintf("bulk_%08x", uint64(time.Now().UnixNano())&0xffffffff)
	}
	return "bulk_" + hex.EncodeToString(buf[:])
}
