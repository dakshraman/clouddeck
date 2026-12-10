// Package traffic inspects Nginx access and error logs to surface live HTTP
// traffic, error rates, p95 latency, and slow endpoints per site.
package traffic

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/sites"
	"clouddeck/agent/internal/store"
)

const (
	maxLogReadBytes = 8 * 1024 * 1024 // Read up to 8 MiB of the tail of each log
	defaultLimit    = 200
	maxLimit        = 1000
	topSlowCount    = 10
)

// accessCombinedRe matches standard Nginx combined access log lines with optional trailing fields:
// $remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent "$http_referer" "$http_user_agent" [extra...]
var accessCombinedRe = regexp.MustCompile(`^(\S+) \S+ \S+ \[([0-9]{2}/[A-Za-z]{3}/[0-9]{4}:[0-9]{2}:[0-9]{2}:[0-9]{2} [+-][0-9]{4})\] "([^"]*)" ([0-9]{3}) ([0-9]+|-) "(.*?)" "(.*?)"(.*)$`)

// accessBasicRe matches minimal Nginx access log lines without referer/user-agent:
// $remote_addr - $remote_user [$time_local] "$request" $status $body_bytes_sent [extra...]
var accessBasicRe = regexp.MustCompile(`^(\S+) \S+ \S+ \[([0-9]{2}/[A-Za-z]{3}/[0-9]{4}:[0-9]{2}:[0-9]{2}:[0-9]{2} [+-][0-9]{4})\] "([^"]*)" ([0-9]{3}) ([0-9]+|-)(.*)$`)

// kvLatencyRe matches key=value or key:value latency fields such as rt=0.123 or request_time=0.456.
var kvLatencyRe = regexp.MustCompile(`(?:^|\s)(?:rt|request_time)[=:]\s*([0-9]+(?:\.[0-9]+)?)`)

// errorLineRe matches Nginx error log lines:
// 2026/12/10 07:15:22 [error] 1234#1234: *567 message...
var errorLineRe = regexp.MustCompile(`^([0-9]{4}/[0-9]{2}/[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}) \[([a-z]+)\] \S+: (?:\*\d+ )?(.*)$`)
var errClientRe = regexp.MustCompile(`client:\s*([^,\s]+)`)
var errRequestRe = regexp.MustCompile(`request:\s*"([^"]*)"`)

// InspectOptions configures filtering for Inspect.
type InspectOptions struct {
	StatusClass  string  // "", "2xx", "3xx", "4xx", "5xx"
	MinLatencyMs float64 // minimum latency in milliseconds
	Query        string  // substring filter (path, IP, method, status)
	Limit        int     // max requests returned (default 200)
}

// RequestEntry represents a single parsed HTTP request from the access log.
type RequestEntry struct {
	Timestamp time.Time `json:"timestamp"`
	IP        string    `json:"ip"`
	Method    string    `json:"method"`
	Path      string    `json:"path"`
	Status    int       `json:"status"`
	LatencyMs float64   `json:"latencyMs"`
	Bytes     int64     `json:"bytes"`
	UserAgent string    `json:"userAgent,omitempty"`
}

// SlowEndpoint aggregates latency and volume for a method+path pair.
type SlowEndpoint struct {
	Method       string  `json:"method"`
	Path         string  `json:"path"`
	Count        int64   `json:"count"`
	ErrorCount   int64   `json:"errorCount"`
	AvgLatencyMs float64 `json:"avgLatencyMs"`
	P95LatencyMs float64 `json:"p95LatencyMs"`
	MaxLatencyMs float64 `json:"maxLatencyMs"`
}

// ErrorEntry represents a parsed line from the Nginx error log.
type ErrorEntry struct {
	Timestamp time.Time `json:"timestamp"`
	Level     string    `json:"level"`
	IP        string    `json:"ip,omitempty"`
	Method    string    `json:"method,omitempty"`
	Path      string    `json:"path,omitempty"`
	Message   string    `json:"message"`
}

// TrafficReport is the complete live traffic inspection payload for a site.
type TrafficReport struct {
	Domain           string         `json:"domain"`
	TotalRequests    int64          `json:"totalRequests"`
	Error5xxCount    int64          `json:"error5xxCount"`
	Error4xxCount    int64          `json:"error4xxCount"`
	P95LatencyMs     float64        `json:"p95LatencyMs"`
	TopSlowEndpoints []SlowEndpoint `json:"topSlowEndpoints"`
	Requests         []RequestEntry `json:"requests"`
	RecentErrors     []ErrorEntry   `json:"recentErrors"`
}

// Service inspects Nginx logs for per-site HTTP traffic.
type Service struct {
	cfg config.Config
	st  *store.Store
}

// New creates a traffic inspection Service.
func New(cfg config.Config, st *store.Store) *Service {
	return &Service{cfg: cfg, st: st}
}

// Inspect parses the site's Nginx access and error logs, computes aggregate
// metrics, and returns filtered request entries.
func (s *Service) Inspect(ctx context.Context, rawDomain string, opts InspectOptions) (TrafficReport, error) {
	if err := ctx.Err(); err != nil {
		return TrafficReport{}, err
	}

	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return TrafficReport{}, err
	}

	if s.st != nil {
		if _, ok := s.st.GetSite(domain); !ok {
			return TrafficReport{}, apierr.NotFound("site_not_found", fmt.Sprintf("site %q does not exist", domain))
		}
	}

	statusClass := strings.ToLower(strings.TrimSpace(opts.StatusClass))
	if statusClass != "" && statusClass != "2xx" && statusClass != "3xx" && statusClass != "4xx" && statusClass != "5xx" {
		return TrafficReport{}, apierr.BadRequest("invalid_status_class", "statusClass must be one of 2xx, 3xx, 4xx, 5xx")
	}

	limit := opts.Limit
	if limit <= 0 {
		limit = defaultLimit
	} else if limit > maxLimit {
		limit = maxLimit
	}

	accessPath := filepath.Join(s.cfg.LogDir, domain+".access.log")
	errorPath := filepath.Join(s.cfg.LogDir, domain+".error.log")

	accessEntries, err := readAccessLog(accessPath)
	if err != nil {
		return TrafficReport{}, apierr.Internal(fmt.Sprintf("read access log: %v", err))
	}

	errorEntries, err := readErrorLog(errorPath)
	if err != nil {
		return TrafficReport{}, apierr.Internal(fmt.Sprintf("read error log: %v", err))
	}

	report := TrafficReport{
		Domain:           domain,
		TopSlowEndpoints: []SlowEndpoint{},
		Requests:         []RequestEntry{},
		RecentErrors:     []ErrorEntry{},
	}

	latencies := make([]float64, 0, len(accessEntries))
	type endpointAgg struct {
		method     string
		path       string
		latencies  []float64
		sum        float64
		max        float64
		errorCount int64
	}
	endpoints := make(map[string]*endpointAgg)

	for _, e := range accessEntries {
		report.TotalRequests++
		if e.Status >= 500 && e.Status < 600 {
			report.Error5xxCount++
		} else if e.Status >= 400 && e.Status < 500 {
			report.Error4xxCount++
		}
		latencies = append(latencies, e.LatencyMs)

		normPath := stripQuery(e.Path)
		if normPath != "" {
			key := e.Method + " " + normPath
			agg, ok := endpoints[key]
			if !ok {
				agg = &endpointAgg{method: e.Method, path: normPath}
				endpoints[key] = agg
			}
			agg.latencies = append(agg.latencies, e.LatencyMs)
			agg.sum += e.LatencyMs
			if e.LatencyMs > agg.max {
				agg.max = e.LatencyMs
			}
			if e.Status >= 400 {
				agg.errorCount++
			}
		}
	}

	report.P95LatencyMs = round2(percentile95(latencies))

	slowList := make([]SlowEndpoint, 0, len(endpoints))
	for _, agg := range endpoints {
		cnt := int64(len(agg.latencies))
		slowList = append(slowList, SlowEndpoint{
			Method:       agg.method,
			Path:         agg.path,
			Count:        cnt,
			ErrorCount:   agg.errorCount,
			AvgLatencyMs: round2(agg.sum / float64(cnt)),
			P95LatencyMs: round2(percentile95(agg.latencies)),
			MaxLatencyMs: round2(agg.max),
		})
	}
	sort.Slice(slowList, func(i, j int) bool {
		if slowList[i].P95LatencyMs != slowList[j].P95LatencyMs {
			return slowList[i].P95LatencyMs > slowList[j].P95LatencyMs
		}
		if slowList[i].AvgLatencyMs != slowList[j].AvgLatencyMs {
			return slowList[i].AvgLatencyMs > slowList[j].AvgLatencyMs
		}
		if slowList[i].Count != slowList[j].Count {
			return slowList[i].Count > slowList[j].Count
		}
		return slowList[i].Path < slowList[j].Path
	})
	if len(slowList) > topSlowCount {
		slowList = slowList[:topSlowCount]
	}
	report.TopSlowEndpoints = slowList

	qLower := strings.ToLower(strings.TrimSpace(opts.Query))

	// Iterate in reverse so newest requests appear first.
	for i := len(accessEntries) - 1; i >= 0; i-- {
		e := accessEntries[i]
		if !matchesStatusClass(e.Status, statusClass) {
			continue
		}
		if opts.MinLatencyMs > 0 && e.LatencyMs < opts.MinLatencyMs {
			continue
		}
		if qLower != "" && !matchesQuery(e, qLower) {
			continue
		}
		report.Requests = append(report.Requests, e)
		if len(report.Requests) >= limit {
			break
		}
	}

	// Include recent error log entries (newest first, capped at 50).
	for i := len(errorEntries) - 1; i >= 0; i-- {
		ee := errorEntries[i]
		if qLower != "" {
			haystack := strings.ToLower(ee.Message + " " + ee.IP + " " + ee.Path + " " + ee.Level)
			if !strings.Contains(haystack, qLower) {
				continue
			}
		}
		report.RecentErrors = append(report.RecentErrors, ee)
		if len(report.RecentErrors) >= 50 {
			break
		}
	}

	return report, nil
}

func readAccessLog(path string) ([]RequestEntry, error) {
	data, err := readTail(path, maxLogReadBytes)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	lines := strings.Split(string(data), "\n")
	entries := make([]RequestEntry, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if e, ok := parseAccessLine(line); ok {
			entries = append(entries, e)
		}
	}
	return entries, nil
}

func parseAccessLine(line string) (RequestEntry, bool) {
	var ip, tsRaw, reqRaw, statusRaw, bytesRaw, userAgent, extra string

	if m := accessCombinedRe.FindStringSubmatch(line); m != nil {
		ip, tsRaw, reqRaw, statusRaw, bytesRaw, userAgent, extra = m[1], m[2], m[3], m[4], m[5], m[7], m[8]
	} else if m := accessBasicRe.FindStringSubmatch(line); m != nil {
		ip, tsRaw, reqRaw, statusRaw, bytesRaw, extra = m[1], m[2], m[3], m[4], m[5], m[6]
	} else {
		return RequestEntry{}, false
	}

	ts, err := time.Parse("02/Jan/2006:15:04:05 -0700", tsRaw)
	if err != nil {
		return RequestEntry{}, false
	}

	status, err := strconv.Atoi(statusRaw)
	if err != nil {
		return RequestEntry{}, false
	}

	var sent int64
	if bytesRaw != "-" {
		sent, _ = strconv.ParseInt(bytesRaw, 10, 64)
	}

	method, reqPath := parseRequestField(reqRaw)
	latencyMs := parseLatencyMs(extra, status)

	return RequestEntry{
		Timestamp: ts.UTC(),
		IP:        ip,
		Method:    method,
		Path:      reqPath,
		Status:    status,
		LatencyMs: round2(latencyMs),
		Bytes:     sent,
		UserAgent: userAgent,
	}, true
}

func parseRequestField(req string) (method, reqPath string) {
	fields := strings.Fields(req)
	if len(fields) == 0 {
		return "UNKNOWN", "/"
	}
	method = strings.ToUpper(fields[0])
	if len(fields) >= 2 {
		reqPath = fields[1]
	} else {
		reqPath = "/"
	}
	return method, reqPath
}

// parseLatencyMs extracts request_time (in seconds) from trailing log fields
// and converts it to milliseconds. If no request_time is present, it falls back
// to 0 ms.
func parseLatencyMs(extra string, _ int) float64 {
	extra = strings.TrimSpace(extra)
	if extra == "" {
		return 0
	}
	if m := kvLatencyRe.FindStringSubmatch(extra); m != nil {
		if secs, err := strconv.ParseFloat(m[1], 64); err == nil && secs >= 0 {
			return secs * 1000
		}
	}
	for _, tok := range strings.Fields(extra) {
		tok = strings.Trim(tok, `"`)
		if tok == "-" {
			continue
		}
		if secs, err := strconv.ParseFloat(tok, 64); err == nil && secs >= 0 {
			return secs * 1000
		}
	}
	return 0
}

func readErrorLog(path string) ([]ErrorEntry, error) {
	data, err := readTail(path, maxLogReadBytes)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	lines := strings.Split(string(data), "\n")
	entries := make([]ErrorEntry, 0, len(lines))
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if e, ok := parseErrorLine(line); ok {
			entries = append(entries, e)
		}
	}
	return entries, nil
}

func parseErrorLine(line string) (ErrorEntry, bool) {
	m := errorLineRe.FindStringSubmatch(line)
	if m == nil {
		return ErrorEntry{}, false
	}
	ts, err := time.Parse("2006/01/02 15:04:05", m[1])
	if err != nil {
		return ErrorEntry{}, false
	}
	entry := ErrorEntry{
		Timestamp: ts.UTC(),
		Level:     m[2],
		Message:   strings.TrimSpace(m[3]),
	}
	if cm := errClientRe.FindStringSubmatch(m[3]); cm != nil {
		entry.IP = cm[1]
	}
	if rm := errRequestRe.FindStringSubmatch(m[3]); rm != nil {
		entry.Method, entry.Path = parseRequestField(rm[1])
	}
	return entry, true
}

func readTail(path string, max int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	size := info.Size()
	truncated := size > max
	start := int64(0)
	if truncated {
		start = size - max
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		return nil, err
	}
	data, err := io.ReadAll(f)
	if err != nil {
		return nil, err
	}
	if truncated {
		if i := bytes.IndexByte(data, '\n'); i >= 0 {
			data = data[i+1:]
		} else {
			data = nil
		}
	}
	return data, nil
}

func stripQuery(p string) string {
	if i := strings.IndexByte(p, '?'); i >= 0 {
		return p[:i]
	}
	return p
}

func matchesStatusClass(status int, class string) bool {
	switch class {
	case "":
		return true
	case "2xx":
		return status >= 200 && status < 300
	case "3xx":
		return status >= 300 && status < 400
	case "4xx":
		return status >= 400 && status < 500
	case "5xx":
		return status >= 500 && status < 600
	default:
		return true
	}
}

func matchesQuery(e RequestEntry, qLower string) bool {
	if strings.Contains(strings.ToLower(e.Path), qLower) {
		return true
	}
	if strings.Contains(strings.ToLower(e.IP), qLower) {
		return true
	}
	if strings.Contains(strings.ToLower(e.Method), qLower) {
		return true
	}
	if strings.Contains(strconv.Itoa(e.Status), qLower) {
		return true
	}
	return false
}

func percentile95(vals []float64) float64 {
	if len(vals) == 0 {
		return 0
	}
	sorted := make([]float64, len(vals))
	copy(sorted, vals)
	sort.Float64s(sorted)
	idx := int(math.Ceil(0.95*float64(len(sorted)))) - 1
	if idx < 0 {
		idx = 0
	}
	if idx >= len(sorted) {
		idx = len(sorted) - 1
	}
	return sorted[idx]
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}
