package dbstudio

import (
	"context"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	"clouddeck/agent/internal/apierr"
)

// SlowQuerySummary represents an aggregated, normalized slow query entry.
// All literal values in Fingerprint are redacted to '?' to prevent leaking PII or credentials.
type SlowQuerySummary struct {
	Fingerprint   string  `json:"fingerprint"`
	Engine        Engine  `json:"engine"`
	Database      string  `json:"database"`
	Count         int64   `json:"count"`
	AvgDurationMs float64 `json:"avgDurationMs"`
	MaxDurationMs float64 `json:"maxDurationMs"`
	LastSeenAt    string  `json:"lastSeenAt,omitempty"`
}

// SlowQueryReport holds the slow-query diagnostic results or explains why diagnostics are unavailable.
type SlowQueryReport struct {
	Available bool               `json:"available"`
	Reason    string             `json:"reason,omitempty"`
	Queries   []SlowQuerySummary `json:"queries"`
	Window    string             `json:"window"`
	DryRun    bool               `json:"dryRun,omitempty"`
}

const (
	defaultSlowQueryWindow = "24h"
	defaultSlowQueryLimit  = 25
	maxSlowQueryLimit      = 100
)

// NormalizeSQLFingerprint strips SQL comments and replaces string, hex, and numeric
// literals with '?' while collapsing excess whitespace, ensuring no raw credentials
// or PII appear in logs or UI output.
func NormalizeSQLFingerprint(raw string) string {
	n := len(raw)
	if n == 0 {
		return ""
	}

	var b strings.Builder
	b.Grow(n)

	writeSpace := func() {
		if b.Len() > 0 {
			s := b.String()
			if s[len(s)-1] != ' ' {
				b.WriteByte(' ')
			}
		}
	}

	isIdentChar := func(c byte) bool {
		return (c >= 'a' && c <= 'z') ||
			(c >= 'A' && c <= 'Z') ||
			(c >= '0' && c <= '9') ||
			c == '_' || c == '$'
	}

	lastOutputByte := func() byte {
		if b.Len() == 0 {
			return 0
		}
		s := b.String()
		return s[len(s)-1]
	}

	i := 0
	for i < n {
		c := raw[i]

		// Collapse whitespace.
		if unicode.IsSpace(rune(c)) {
			writeSpace()
			i++
			continue
		}

		// Block comments /* ... */
		if c == '/' && i+1 < n && raw[i+1] == '*' {
			i += 2
			for i < n {
				if raw[i] == '*' && i+1 < n && raw[i+1] == '/' {
					i += 2
					break
				}
				i++
			}
			writeSpace()
			continue
		}

		// Line comments -- ... or # ...
		if (c == '-' && i+1 < n && raw[i+1] == '-') || c == '#' {
			for i < n && raw[i] != '\n' {
				i++
			}
			writeSpace()
			continue
		}

		// Typed string literals: X'...', x'...', B'...', b'...', N'...', n'...'
		if (c == 'x' || c == 'X' || c == 'b' || c == 'B' || c == 'n' || c == 'N') &&
			i+1 < n && raw[i+1] == '\'' && (i == 0 || !isIdentChar(raw[i-1])) {
			i += 2
			for i < n {
				if raw[i] == '\\' && i+1 < n {
					i += 2
					continue
				}
				if raw[i] == '\'' {
					if i+1 < n && raw[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			b.WriteByte('?')
			continue
		}

		// Single-quoted string literals '...'
		if c == '\'' {
			i++
			for i < n {
				if raw[i] == '\\' && i+1 < n {
					i += 2
					continue
				}
				if raw[i] == '\'' {
					if i+1 < n && raw[i+1] == '\'' {
						i += 2
						continue
					}
					i++
					break
				}
				i++
			}
			b.WriteByte('?')
			continue
		}

		// Dollar-quoted strings $$...$$ (PostgreSQL)
		if c == '$' && i+1 < n && raw[i+1] == '$' {
			i += 2
			end := strings.Index(raw[i:], "$$")
			if end >= 0 {
				i += end + 2
			} else {
				i = n
			}
			b.WriteByte('?')
			continue
		}

		// Hex literals 0x...
		if c == '0' && i+1 < n && (raw[i+1] == 'x' || raw[i+1] == 'X') &&
			(i == 0 || !isIdentChar(raw[i-1])) {
			i += 2
			for i < n && isHexDigit(raw[i]) {
				i++
			}
			b.WriteByte('?')
			continue
		}

		// Numeric literals (integers, floats, scientific notation) not attached to identifiers.
		if c >= '0' && c <= '9' && !isIdentChar(lastOutputByte()) && (i == 0 || !isIdentChar(raw[i-1])) {
			i++
			for i < n && raw[i] >= '0' && raw[i] <= '9' {
				i++
			}
			if i+1 < n && raw[i] == '.' && raw[i+1] >= '0' && raw[i+1] <= '9' {
				i++
				for i < n && raw[i] >= '0' && raw[i] <= '9' {
					i++
				}
			}
			if i < n && (raw[i] == 'e' || raw[i] == 'E') {
				j := i + 1
				if j < n && (raw[j] == '+' || raw[j] == '-') {
					j++
				}
				if j < n && raw[j] >= '0' && raw[j] <= '9' {
					i = j
					for i < n && raw[i] >= '0' && raw[i] <= '9' {
						i++
					}
				}
			}
			b.WriteByte('?')
			continue
		}

		b.WriteByte(c)
		i++
	}

	return strings.TrimSpace(b.String())
}

func isHexDigit(c byte) bool {
	return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f') || (c >= 'A' && c <= 'F')
}

func normalizeSlowQueryWindow(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1h", "6h", "24h", "7d":
		return strings.ToLower(strings.TrimSpace(raw))
	default:
		return defaultSlowQueryWindow
	}
}

func clampSlowQueryLimit(limit int) int {
	if limit <= 0 {
		return defaultSlowQueryLimit
	}
	if limit > maxSlowQueryLimit {
		return maxSlowQueryLimit
	}
	return limit
}

// SlowQueries returns aggregated, normalized slow-query summaries for the requested engine
// ("mysql", "postgres", or ""/"all" for both) and optional database filter.
func (s *Service) SlowQueries(ctx context.Context, rawEngine, rawDB, window string, limit int) (SlowQueryReport, error) {
	win := normalizeSlowQueryWindow(window)
	lim := clampSlowQueryLimit(limit)
	dbFilter := strings.TrimSpace(rawDB)
	if dbFilter != "" && !identRe.MatchString(dbFilter) {
		return SlowQueryReport{}, apierr.BadRequest("invalid_database", "invalid database name")
	}

	engines, err := resolveDiagnosticEngines(rawEngine)
	if err != nil {
		return SlowQueryReport{}, err
	}

	if s.cfg.DryRun {
		return dryRunSlowQueryReport(engines, dbFilter, win, lim), nil
	}

	var allQueries []SlowQuerySummary
	var reasons []string
	anyAvailable := false

	for _, eng := range engines {
		switch eng {
		case EngineMySQL:
			q, reason, ok := s.queryMySQLSlowQueries(ctx, dbFilter, lim)
			if ok {
				anyAvailable = true
				allQueries = append(allQueries, q...)
			} else if reason != "" {
				reasons = append(reasons, reason)
			}
		case EnginePostgres:
			q, reason, ok := s.queryPostgresSlowQueries(ctx, dbFilter, lim)
			if ok {
				anyAvailable = true
				allQueries = append(allQueries, q...)
			} else if reason != "" {
				reasons = append(reasons, reason)
			}
		}
	}

	if !anyAvailable {
		reason := "Slow query diagnostics are unavailable on this host."
		if len(reasons) > 0 {
			reason = strings.Join(reasons, " ")
		}
		return SlowQueryReport{
			Available: false,
			Reason:    reason,
			Queries:   []SlowQuerySummary{},
			Window:    win,
		}, nil
	}

	sort.Slice(allQueries, func(i, j int) bool {
		if allQueries[i].AvgDurationMs == allQueries[j].AvgDurationMs {
			return allQueries[i].Count > allQueries[j].Count
		}
		return allQueries[i].AvgDurationMs > allQueries[j].AvgDurationMs
	})
	if len(allQueries) > lim {
		allQueries = allQueries[:lim]
	}
	if allQueries == nil {
		allQueries = []SlowQuerySummary{}
	}

	return SlowQueryReport{
		Available: true,
		Reason:    strings.Join(reasons, " "),
		Queries:   allQueries,
		Window:    win,
	}, nil
}

func resolveDiagnosticEngines(raw string) ([]Engine, error) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	if trimmed == "" || trimmed == "all" {
		return []Engine{EngineMySQL, EnginePostgres}, nil
	}
	eng, err := validateEngine(trimmed)
	if err != nil {
		return nil, err
	}
	return []Engine{eng}, nil
}

func (s *Service) queryMySQLSlowQueries(ctx context.Context, dbFilter string, limit int) ([]SlowQuerySummary, string, bool) {
	whereExtra := ""
	if dbFilter != "" {
		escaped := strings.ReplaceAll(dbFilter, "'", "''")
		whereExtra = fmt.Sprintf(" AND SCHEMA_NAME = '%s'", escaped)
	}

	sql := fmt.Sprintf(`SELECT
  COALESCE(DIGEST_TEXT, ''),
  COALESCE(SCHEMA_NAME, ''),
  COUNT_STAR,
  ROUND(AVG_TIMER_WAIT / 1000000000, 2),
  ROUND(MAX_TIMER_WAIT / 1000000000, 2),
  COALESCE(DATE_FORMAT(LAST_SEEN, '%%Y-%%m-%%dT%%H:%%i:%%sZ'), '')
FROM performance_schema.events_statements_summary_by_digest
WHERE DIGEST_TEXT IS NOT NULL
  AND DIGEST_TEXT != ''
  AND COALESCE(SCHEMA_NAME, '') NOT IN ('performance_schema', 'information_schema', 'mysql', 'sys')%s
ORDER BY SUM_TIMER_WAIT DESC
LIMIT %d;`, whereExtra, limit)

	res, err := s.execMySQL(ctx, "performance_schema", sql, false)
	if err != nil {
		return nil, fmt.Sprintf("MySQL performance_schema unavailable: %s", err.Error()), false
	}

	out := make([]SlowQuerySummary, 0, len(res.Rows))
	for _, row := range res.Rows {
		if len(row) < 6 {
			continue
		}
		fp := NormalizeSQLFingerprint(derefStr(row[0]))
		if fp == "" {
			continue
		}
		out = append(out, SlowQuerySummary{
			Fingerprint:   fp,
			Engine:        EngineMySQL,
			Database:      derefStr(row[1]),
			Count:         parseInt64(derefStr(row[2])),
			AvgDurationMs: parseFloat64(derefStr(row[3])),
			MaxDurationMs: parseFloat64(derefStr(row[4])),
			LastSeenAt:    derefStr(row[5]),
		})
	}
	return out, "", true
}

func (s *Service) queryPostgresSlowQueries(ctx context.Context, dbFilter string, limit int) ([]SlowQuerySummary, string, bool) {
	whereExtra := ""
	if dbFilter != "" {
		escaped := strings.ReplaceAll(dbFilter, "'", "''")
		whereExtra = fmt.Sprintf(" AND d.datname = '%s'", escaped)
	}

	sql := fmt.Sprintf(`SELECT
  s.query,
  COALESCE(d.datname, ''),
  s.calls,
  ROUND(s.mean_exec_time::numeric, 2),
  ROUND(s.max_exec_time::numeric, 2)
FROM pg_stat_statements s
LEFT JOIN pg_database d ON d.oid = s.dbid
WHERE s.query IS NOT NULL
  AND s.query != ''%s
ORDER BY s.total_exec_time DESC
LIMIT %d;`, whereExtra, limit)

	res, err := s.execPostgres(ctx, "postgres", sql)
	if err != nil {
		return nil, fmt.Sprintf("PostgreSQL pg_stat_statements unavailable: %s", err.Error()), false
	}

	out := make([]SlowQuerySummary, 0, len(res.Rows))
	for _, row := range res.Rows {
		if len(row) < 5 {
			continue
		}
		fp := NormalizeSQLFingerprint(derefStr(row[0]))
		if fp == "" {
			continue
		}
		out = append(out, SlowQuerySummary{
			Fingerprint:   fp,
			Engine:        EnginePostgres,
			Database:      derefStr(row[1]),
			Count:         parseInt64(derefStr(row[2])),
			AvgDurationMs: parseFloat64(derefStr(row[3])),
			MaxDurationMs: parseFloat64(derefStr(row[4])),
		})
	}
	return out, "", true
}

func dryRunSlowQueryReport(engines []Engine, dbFilter, window string, limit int) SlowQueryReport {
	now := time.Now().UTC()
	samples := []SlowQuerySummary{
		{
			Fingerprint:   NormalizeSQLFingerprint("SELECT o.id, o.total, u.email FROM orders o JOIN users u ON u.id = o.user_id WHERE u.tenant_id = 42 AND o.status = 'pending' ORDER BY o.created_at DESC LIMIT 50"),
			Engine:        EngineMySQL,
			Database:      "app_production",
			Count:         184,
			AvgDurationMs: 412.6,
			MaxDurationMs: 1290.4,
			LastSeenAt:    now.Add(-4 * time.Minute).Format(time.RFC3339),
		},
		{
			Fingerprint:   NormalizeSQLFingerprint("UPDATE sessions SET last_seen_at = '2026-12-18 06:00:00', token = 'secret_tok_123' WHERE user_id = 9912 AND expired = 0"),
			Engine:        EngineMySQL,
			Database:      "app_production",
			Count:         940,
			AvgDurationMs: 145.2,
			MaxDurationMs: 680.0,
			LastSeenAt:    now.Add(-9 * time.Minute).Format(time.RFC3339),
		},
		{
			Fingerprint:   NormalizeSQLFingerprint("SELECT event_type, COUNT(*) FROM audit_events WHERE actor_ip = '203.0.113.10' AND created_at >= '2026-12-17' GROUP BY event_type"),
			Engine:        EnginePostgres,
			Database:      "analytics",
			Count:         67,
			AvgDurationMs: 328.9,
			MaxDurationMs: 980.1,
			LastSeenAt:    now.Add(-12 * time.Minute).Format(time.RFC3339),
		},
		{
			Fingerprint:   NormalizeSQLFingerprint("SELECT id, payload FROM job_queue WHERE state = 'queued' AND attempts < 5 ORDER BY run_at ASC LIMIT 25"),
			Engine:        EnginePostgres,
			Database:      "analytics",
			Count:         512,
			AvgDurationMs: 96.4,
			MaxDurationMs: 310.7,
			LastSeenAt:    now.Add(-2 * time.Minute).Format(time.RFC3339),
		},
	}

	engineSet := make(map[Engine]bool, len(engines))
	for _, e := range engines {
		engineSet[e] = true
	}

	filtered := make([]SlowQuerySummary, 0, len(samples))
	for _, item := range samples {
		if !engineSet[item.Engine] {
			continue
		}
		if dbFilter != "" && !strings.EqualFold(item.Database, dbFilter) {
			continue
		}
		filtered = append(filtered, item)
		if len(filtered) >= limit {
			break
		}
	}

	return SlowQueryReport{
		Available: true,
		Queries:   filtered,
		Window:    window,
		DryRun:    true,
	}
}

func derefStr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func parseInt64(s string) int64 {
	v, _ := strconv.ParseInt(strings.TrimSpace(s), 10, 64)
	return v
}

func parseFloat64(s string) float64 {
	v, _ := strconv.ParseFloat(strings.TrimSpace(s), 64)
	return v
}
