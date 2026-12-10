package envvault

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
)

func newTestService(t *testing.T) (*Service, string) {
	t.Helper()
	dir := t.TempDir()
	auditLog, err := audit.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.Config{
		StateDir: dir,
		Webroot:  filepath.Join(dir, "www"),
		DryRun:   true,
	}
	return New(cfg, nil, auditLog), dir
}

func TestEnvGetSavePreservesCommentsAndRollback(t *testing.T) {
	svc, dir := newTestService(t)
	ctx := context.Background()
	domain := "example.com"

	// Initially missing.
	initial, err := svc.GetEnv(domain)
	if err != nil {
		t.Fatalf("GetEnv missing: %v", err)
	}
	if initial.Exists {
		t.Fatalf("expected Exists=false initially")
	}

	// Save raw .env with comments.
	rawV1 := "# App configuration\nAPP_ENV=production\nAPP_KEY=\"secret 123\"\n# Database\nDB_HOST=127.0.0.1\n"
	savedV1, err := svc.SaveEnv(ctx, domain, SaveInput{Raw: &rawV1}, false)
	if err != nil {
		t.Fatalf("SaveEnv raw: %v", err)
	}
	if !savedV1.Exists {
		t.Fatalf("expected Exists=true after save")
	}
	if len(savedV1.Entries) != 3 {
		t.Fatalf("expected 3 entries, got %d: %+v", len(savedV1.Entries), savedV1.Entries)
	}
	if savedV1.Entries[1].Key != "APP_KEY" || savedV1.Entries[1].Value != "secret 123" {
		t.Errorf("unexpected APP_KEY entry: %+v", savedV1.Entries[1])
	}

	// Update via structured entries and verify comments are preserved.
	savedV2, err := svc.SaveEnv(ctx, domain, SaveInput{
		Entries: []Entry{
			{Key: "APP_ENV", Value: "staging"},
			{Key: "APP_KEY", Value: "secret 123"},
			{Key: "DB_HOST", Value: "10.0.0.5"},
			{Key: "NEW_VAR", Value: "hello"},
		},
	}, true)
	if err != nil {
		t.Fatalf("SaveEnv entries: %v", err)
	}
	if !strings.Contains(savedV2.Raw, "# App configuration") {
		t.Errorf("expected comment to be preserved:\n%s", savedV2.Raw)
	}
	if !strings.Contains(savedV2.Raw, "APP_ENV=staging") {
		t.Errorf("expected APP_ENV=staging:\n%s", savedV2.Raw)
	}
	if !strings.Contains(savedV2.Raw, "NEW_VAR=hello") {
		t.Errorf("expected NEW_VAR=hello:\n%s", savedV2.Raw)
	}

	// Verify history has 2 revisions (newest first).
	hist, err := svc.ListHistory(domain)
	if err != nil {
		t.Fatalf("ListHistory: %v", err)
	}
	if len(hist) != 2 {
		t.Fatalf("expected 2 revisions, got %d", len(hist))
	}

	// Rollback to v1 (hist[1]).
	rolled, err := svc.Rollback(ctx, domain, hist[1].ID)
	if err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if !strings.Contains(rolled.Raw, "APP_ENV=production") {
		t.Errorf("expected rollback to restore APP_ENV=production:\n%s", rolled.Raw)
	}
	if strings.Contains(rolled.Raw, "NEW_VAR") {
		t.Errorf("expected rollback to remove NEW_VAR:\n%s", rolled.Raw)
	}

	// Verify file on disk matches.
	diskBytes, err := os.ReadFile(filepath.Join(dir, "www", domain, ".env"))
	if err != nil {
		t.Fatal(err)
	}
	if string(diskBytes) != rolled.Raw {
		t.Errorf("disk .env mismatch")
	}
}

func TestEnvHistoryRetentionMax20(t *testing.T) {
	svc, _ := newTestService(t)
	ctx := context.Background()
	domain := "retain.example.com"

	for i := 1; i <= 25; i++ {
		raw := fmt.Sprintf("COUNT=%d\n", i)
		if _, err := svc.SaveEnv(ctx, domain, SaveInput{Raw: &raw}, false); err != nil {
			t.Fatalf("SaveEnv %d: %v", i, err)
		}
	}

	hist, err := svc.ListHistory(domain)
	if err != nil {
		t.Fatalf("ListHistory: %v", err)
	}
	if len(hist) != 20 {
		t.Fatalf("expected 20 retained revisions, got %d", len(hist))
	}
	if !strings.Contains(hist[0].Raw, "COUNT=25") {
		t.Errorf("expected newest revision to be COUNT=25, got %q", hist[0].Raw)
	}
}
