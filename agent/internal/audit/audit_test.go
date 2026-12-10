package audit

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestReadRecentEmptyAndNil(t *testing.T) {
	var nilLog *Log
	recs, err := nilLog.ReadRecent(10, "", "")
	if err != nil {
		t.Fatalf("nil ReadRecent error = %v", err)
	}
	if len(recs) != 0 {
		t.Fatalf("nil ReadRecent len = %d, want 0", len(recs))
	}

	l, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	recs, err = l.ReadRecent(10, "", "")
	if err != nil {
		t.Fatalf("missing file ReadRecent error = %v", err)
	}
	if len(recs) != 0 {
		t.Fatalf("missing file ReadRecent len = %d, want 0", len(recs))
	}
}

func TestReadRecentOrderLimitAndFilters(t *testing.T) {
	l, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	base := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	entries := []Record{
		{
			TS:     base,
			Action: "site.create",
			Params: map[string]any{"domain": "alpha.example.com"},
			Result: ResultAccepted,
		},
		{
			TS:     base.Add(time.Minute),
			Action: "firewall.rule.add",
			Params: map[string]any{"port": 443, "protocol": "tcp"},
			Result: ResultAccepted,
		},
		{
			TS:     base.Add(2 * time.Minute),
			Action: "site.delete",
			Params: map[string]any{"domain": "beta.example.com"},
			Result: ResultRejected,
			Error:  "site still has active backup",
		},
		{
			TS:     base.Add(3 * time.Minute),
			Action: "security.unban",
			Params: map[string]any{"jail": "sshd", "ip": "192.0.2.10"},
			Result: ResultAccepted,
		},
	}

	for _, rec := range entries {
		if err := l.Append(rec); err != nil {
			t.Fatalf("Append: %v", err)
		}
	}

	t.Run("newest first and limit", func(t *testing.T) {
		recs, err := l.ReadRecent(2, "", "")
		if err != nil {
			t.Fatalf("ReadRecent: %v", err)
		}
		if len(recs) != 2 {
			t.Fatalf("len = %d, want 2", len(recs))
		}
		if recs[0].Action != "security.unban" || recs[1].Action != "site.delete" {
			t.Fatalf("unexpected order: %+v", recs)
		}
	})

	t.Run("action filter prefix and substring", func(t *testing.T) {
		recs, err := l.ReadRecent(10, "SITE", "")
		if err != nil {
			t.Fatalf("ReadRecent: %v", err)
		}
		if len(recs) != 2 {
			t.Fatalf("len = %d, want 2", len(recs))
		}
		if recs[0].Action != "site.delete" || recs[1].Action != "site.create" {
			t.Fatalf("unexpected filtered actions: %+v", recs)
		}

		recs, err = l.ReadRecent(10, "rule.add", "")
		if err != nil {
			t.Fatalf("ReadRecent: %v", err)
		}
		if len(recs) != 1 || recs[0].Action != "firewall.rule.add" {
			t.Fatalf("unexpected substring match: %+v", recs)
		}
	})

	t.Run("query matches params, error, and result", func(t *testing.T) {
		recs, err := l.ReadRecent(10, "", "192.0.2.10")
		if err != nil {
			t.Fatalf("ReadRecent: %v", err)
		}
		if len(recs) != 1 || recs[0].Action != "security.unban" {
			t.Fatalf("params query = %+v", recs)
		}

		recs, err = l.ReadRecent(10, "", "active backup")
		if err != nil {
			t.Fatalf("ReadRecent: %v", err)
		}
		if len(recs) != 1 || recs[0].Action != "site.delete" {
			t.Fatalf("error query = %+v", recs)
		}

		recs, err = l.ReadRecent(10, "", "rejected")
		if err != nil {
			t.Fatalf("ReadRecent: %v", err)
		}
		if len(recs) != 1 || recs[0].Action != "site.delete" {
			t.Fatalf("result query = %+v", recs)
		}
	})

	t.Run("combined action and query", func(t *testing.T) {
		recs, err := l.ReadRecent(10, "site.", "alpha")
		if err != nil {
			t.Fatalf("ReadRecent: %v", err)
		}
		if len(recs) != 1 || recs[0].Action != "site.create" {
			t.Fatalf("combined filter = %+v", recs)
		}
	})
}

func TestReadRecentSkipsMalformedLines(t *testing.T) {
	dir := t.TempDir()
	l, err := Open(dir)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}

	raw := "\n" +
		`{"ts":"2026-01-01T12:00:00Z","action":"site.create","params":{"domain":"a.test"},"result":"accepted"}` + "\n" +
		"{not-valid-json\n" +
		`{"ts":"2026-01-01T12:05:00Z","action":"site.delete","params":{"domain":"b.test"},"result":"accepted"}` + "\n"
	if err := os.WriteFile(filepath.Join(dir, "audit.log"), []byte(raw), 0o600); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	recs, err := l.ReadRecent(10, "", "")
	if err != nil {
		t.Fatalf("ReadRecent: %v", err)
	}
	if len(recs) != 2 {
		t.Fatalf("len = %d, want 2", len(recs))
	}
	if recs[0].Action != "site.delete" || recs[1].Action != "site.create" {
		t.Fatalf("unexpected records: %+v", recs)
	}
}
