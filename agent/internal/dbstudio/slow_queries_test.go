package dbstudio

import (
	"context"
	"strings"
	"testing"

	"clouddeck/agent/internal/config"
)

func TestNormalizeSQLFingerprint(t *testing.T) {
	cases := []struct {
		name string
		raw  string
		want string
	}{
		{
			name: "single_quoted_strings_and_numbers",
			raw:  "SELECT * FROM users WHERE email = 'alice@example.com' AND age > 21 AND balance >= 99.50",
			want: "SELECT * FROM users WHERE email = ? AND age > ? AND balance >= ?",
		},
		{
			name: "escaped_quotes_and_credentials",
			raw:  `UPDATE users SET password_hash = 's3cr\'et''pass', api_key = 'tok_abc123' WHERE id = 42`,
			want: "UPDATE users SET password_hash = ?, api_key = ? WHERE id = ?",
		},
		{
			name: "preserves_identifiers_with_digits",
			raw:  "SELECT col1, user_2_id FROM table_v3 WHERE status_code = 200",
			want: "SELECT col1, user_2_id FROM table_v3 WHERE status_code = ?",
		},
		{
			name: "strips_comments_and_collapses_whitespace",
			raw:  "/* pii: john@doe.com */ SELECT  id\n\tFROM   sessions -- token=abc\n WHERE ttl < 3600",
			want: "SELECT id FROM sessions WHERE ttl < ?",
		},
		{
			name: "hex_and_dollar_quoted_literals",
			raw:  "SELECT * FROM tokens WHERE raw = 0xdeadbeef AND note = $$private secret$$ AND exp = 1e6",
			want: "SELECT * FROM tokens WHERE raw = ? AND note = ? AND exp = ?",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := NormalizeSQLFingerprint(tc.raw)
			if got != tc.want {
				t.Fatalf("NormalizeSQLFingerprint(%q)\n got: %q\nwant: %q", tc.raw, got, tc.want)
			}
		})
	}
}

func TestSlowQueriesDryRun(t *testing.T) {
	svc := New(config.Config{DryRun: true})
	ctx := context.Background()

	report, err := svc.SlowQueries(ctx, "", "", "24h", 10)
	if err != nil {
		t.Fatalf("SlowQueries DryRun error: %v", err)
	}
	if !report.Available || !report.DryRun {
		t.Fatalf("expected Available=true and DryRun=true, got %+v", report)
	}
	if report.Window != "24h" {
		t.Fatalf("expected window 24h, got %q", report.Window)
	}
	if len(report.Queries) == 0 {
		t.Fatal("expected non-empty dry-run slow queries")
	}

	forbidden := []string{"secret_tok_123", "203.0.113.10", "2026-12-18", "9912"}
	for _, q := range report.Queries {
		if !strings.Contains(q.Fingerprint, "?") {
			t.Fatalf("expected normalized fingerprint with '?', got %q", q.Fingerprint)
		}
		for _, bad := range forbidden {
			if strings.Contains(q.Fingerprint, bad) {
				t.Fatalf("fingerprint %q leaked literal %q", q.Fingerprint, bad)
			}
		}
	}

	pgReport, err := svc.SlowQueries(ctx, "postgres", "", "7d", 5)
	if err != nil {
		t.Fatalf("SlowQueries postgres DryRun error: %v", err)
	}
	if pgReport.Window != "7d" || len(pgReport.Queries) == 0 {
		t.Fatalf("unexpected postgres DryRun report: %+v", pgReport)
	}
	for _, q := range pgReport.Queries {
		if q.Engine != EnginePostgres {
			t.Fatalf("expected only postgres queries, got %q", q.Engine)
		}
	}

	if _, err := svc.SlowQueries(ctx, "sqlite", "", "24h", 10); err == nil {
		t.Fatal("expected invalid_engine error for sqlite")
	}
	if _, err := svc.SlowQueries(ctx, "mysql", "bad;db", "24h", 10); err == nil {
		t.Fatal("expected invalid_database error for bad;db")
	}
}
