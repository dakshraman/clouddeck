package configops

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
)

func newTestService(t *testing.T) (*Service, *audit.Log, string) {
	t.Helper()
	dir := t.TempDir()
	auditLog, err := audit.Open(dir)
	if err != nil {
		t.Fatalf("open audit log: %v", err)
	}
	svc := New(config.Config{StateDir: dir}, auditLog)
	return svc, auditLog, dir
}

func TestRedactDiff(t *testing.T) {
	raw := strings.Join([]string{
		`+ DB_PASSWORD=supersecretpass`,
		`- api_key: "sk_live_123456789"`,
		`+ "auth_token": 'tok_abc_999'`,
		`+ Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig`,
		`+ DATABASE_URL=postgres://admin:p4ssw0rd@db.internal:5432/app`,
		`+ server_name example.com;`,
		`-----BEGIN RSA PRIVATE KEY-----`,
		`MIIEowIBAAKCAQEAtestkeymaterial`,
		`-----END RSA PRIVATE KEY-----`,
	}, "\n")

	redacted := RedactDiff(raw)

	for _, leaked := range []string{
		"supersecretpass",
		"sk_live_123456789",
		"tok_abc_999",
		"eyJhbGciOiJIUzI1NiJ9",
		"p4ssw0rd",
		"MIIEowIBAAKCAQEAtestkeymaterial",
	} {
		if strings.Contains(redacted, leaked) {
			t.Fatalf("redacted diff still contains secret %q:\n%s", leaked, redacted)
		}
	}

	if !strings.Contains(redacted, "server_name example.com;") {
		t.Fatalf("non-secret line should be preserved:\n%s", redacted)
	}
	if !strings.Contains(redacted, "[REDACTED]") || !strings.Contains(redacted, "[REDACTED PRIVATE KEY]") {
		t.Fatalf("expected redaction markers in output:\n%s", redacted)
	}
}

func TestRecordRevisionRedactsAndSavesProtectedSnapshot(t *testing.T) {
	svc, _, _ := newTestService(t)
	rev, err := svc.RecordRevision(
		"alice",
		"nginx:example.com",
		"Enable TLS and proxy auth",
		`+ proxy_set_header Authorization "Bearer secret-token-123";`,
		[]byte("server { listen 443 ssl; }"),
		"applied",
	)
	if err != nil {
		t.Fatalf("RecordRevision: %v", err)
	}
	if strings.Contains(rev.RedactedDiff, "secret-token-123") {
		t.Fatalf("secret leaked in revision diff: %s", rev.RedactedDiff)
	}
	if rev.SnapshotPath == "" {
		t.Fatal("expected SnapshotPath to be populated")
	}
	info, err := os.Stat(rev.SnapshotPath)
	if err != nil {
		t.Fatalf("stat snapshot: %v", err)
	}
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("expected snapshot mode 0600, got %o", info.Mode().Perm())
	}

	revs, err := svc.ListRevisions(10)
	if err != nil {
		t.Fatalf("ListRevisions: %v", err)
	}
	if len(revs) != 1 || revs[0].ID != rev.ID {
		t.Fatalf("unexpected revisions: %+v", revs)
	}
}

func TestRollbackConflictCheckAndSuccess(t *testing.T) {
	svc, _, _ := newTestService(t)
	base := time.Date(2026, 12, 18, 10, 0, 0, 0, time.UTC)
	svc.now = func() time.Time { return base }

	rev1, err := svc.RecordRevision("alice", "php-fpm:8.3", "Tune pm.max_children", "+ pm.max_children = 20", []byte("pm.max_children = 10"), "applied")
	if err != nil {
		t.Fatalf("RecordRevision rev1: %v", err)
	}

	// Unrelated resource edit should NOT block rev1 rollback.
	svc.now = func() time.Time { return base.Add(1 * time.Minute) }
	if _, err := svc.RecordRevision("bob", "redis:main", "Set maxmemory", "+ maxmemory 256mb", []byte("maxmemory 128mb"), "applied"); err != nil {
		t.Fatalf("RecordRevision redis: %v", err)
	}

	preview, err := svc.PreviewRollback(rev1.ID)
	if err != nil {
		t.Fatalf("PreviewRollback rev1: %v", err)
	}
	if !preview.CanRollback || preview.HasConflict {
		t.Fatalf("expected rev1 to be rollbackable without conflict, got %+v", preview)
	}

	// Newer edit on the SAME resource MUST trigger a conflict.
	svc.now = func() time.Time { return base.Add(2 * time.Minute) }
	rev2, err := svc.RecordRevision("bob", "php-fpm:8.3", "Raise pm.max_children", "+ pm.max_children = 40", []byte("pm.max_children = 20"), "applied")
	if err != nil {
		t.Fatalf("RecordRevision rev2: %v", err)
	}

	previewConflict, err := svc.PreviewRollback(rev1.ID)
	if err != nil {
		t.Fatalf("PreviewRollback conflict: %v", err)
	}
	if previewConflict.CanRollback || !previewConflict.HasConflict || len(previewConflict.ConflictingRevisions) != 1 {
		t.Fatalf("expected conflict on rev1, got %+v", previewConflict)
	}

	// Attempting to Rollback rev1 must fail with 409 Conflict.
	if _, err := svc.Rollback(context.Background(), rev1.ID); err == nil {
		t.Fatal("expected Rollback on conflicted revision to fail")
	} else if apiErr, ok := apierr.As(err); !ok || apiErr.Status != 409 {
		t.Fatalf("expected 409 conflict error, got %v", err)
	}

	// Rolling back rev2 (latest on php-fpm:8.3) should succeed and invoke RestoreFunc.
	var restored []byte
	svc.SetRestoreFunc(func(_ context.Context, r ConfigRevision, snap []byte) error {
		if r.ID != rev2.ID {
			return errors.New("unexpected revision id")
		}
		restored = append([]byte(nil), snap...)
		return nil
	})

	svc.now = func() time.Time { return base.Add(3 * time.Minute) }
	res, err := svc.Rollback(context.Background(), rev2.ID)
	if err != nil {
		t.Fatalf("Rollback rev2: %v", err)
	}
	if string(restored) != "pm.max_children = 20" {
		t.Fatalf("unexpected restored snapshot: %q", string(restored))
	}
	if !res.RolledBackRevision.RolledBack || res.NewRevision.Outcome != "rolled_back" {
		t.Fatalf("unexpected rollback result: %+v", res)
	}
}

func TestRollbackFailureLeavesRevisionUnrolled(t *testing.T) {
	svc, _, _ := newTestService(t)
	rev, err := svc.RecordRevision("alice", "nginx:main", "Enable gzip", "+ gzip on;", []byte("gzip off;"), "applied")
	if err != nil {
		t.Fatalf("RecordRevision: %v", err)
	}

	svc.SetRestoreFunc(func(_ context.Context, _ ConfigRevision, _ []byte) error {
		return errors.New("nginx -t failed")
	})

	if _, err := svc.Rollback(context.Background(), rev.ID); err == nil {
		t.Fatal("expected rollback error when restoreFunc fails")
	}

	revs, err := svc.ListRevisions(10)
	if err != nil {
		t.Fatalf("ListRevisions: %v", err)
	}
	if len(revs) != 1 || revs[0].RolledBack {
		t.Fatalf("failed rollback should not mark revision rolledBack: %+v", revs)
	}
}

func TestMaintenanceWindowLifecycleAndExpiryAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	auditLog, err := audit.Open(dir)
	if err != nil {
		t.Fatalf("open audit log: %v", err)
	}

	now := time.Date(2026, 12, 18, 12, 0, 0, 0, time.UTC)
	svc1 := New(config.Config{StateDir: dir}, auditLog)
	svc1.now = func() time.Time { return now }

	win1, err := svc1.StartMaintenance("site:example.com", "Deploying DB schema", 30*time.Minute, true, "admin")
	if err != nil {
		t.Fatalf("StartMaintenance win1: %v", err)
	}
	win2, err := svc1.StartMaintenance("all", "Kernel security patch", 2*time.Hour, true, "admin")
	if err != nil {
		t.Fatalf("StartMaintenance win2: %v", err)
	}

	if !svc1.ShouldSuppressAlerts("site:example.com") {
		t.Fatal("expected alerts to be suppressed for site:example.com")
	}
	svc1.AuditSuppressedEvent("high_cpu", "site:example.com")

	// Cancel win2 manually.
	cancelled, err := svc1.CancelMaintenance(win2.ID)
	if err != nil {
		t.Fatalf("CancelMaintenance: %v", err)
	}
	if cancelled.Active || cancelled.CancelledAt == nil {
		t.Fatalf("expected win2 to be inactive after cancel: %+v", cancelled)
	}

	// Simulate restart 45 minutes later (past win1's 30m ExpiresAt).
	svc2 := New(config.Config{StateDir: dir}, auditLog)
	svc2.now = func() time.Time { return now.Add(45 * time.Minute) }

	active, err := svc2.ActiveMaintenance()
	if err != nil {
		t.Fatalf("ActiveMaintenance after restart: %v", err)
	}
	if len(active) != 0 {
		t.Fatalf("expected 0 active maintenance windows after expiry, got %+v", active)
	}
	if svc2.ShouldSuppressAlerts("site:example.com") {
		t.Fatal("expected alert suppression to stop once maintenance window expired")
	}

	// Verify expired state was persisted to disk and win1 is marked inactive.
	all, err := svc2.ListMaintenance()
	if err != nil {
		t.Fatalf("ListMaintenance: %v", err)
	}
	for _, w := range all {
		if w.ID == win1.ID && w.Active {
			t.Fatalf("win1 should be persisted as inactive after expiry: %+v", w)
		}
	}

	// Verify audit log recorded expiry and suppressed event.
	if _, err := os.Stat(filepath.Join(dir, "audit.log")); err != nil {
		t.Fatalf("expected audit.log to exist: %v", err)
	}
	recs, err := auditLog.ReadRecent(20, "configops.maintenance", "")
	if err != nil {
		t.Fatalf("ReadRecent audit: %v", err)
	}
	if len(recs) < 4 {
		t.Fatalf("expected maintenance audit records (start, cancel, suppressed, expired), got %d", len(recs))
	}
}
