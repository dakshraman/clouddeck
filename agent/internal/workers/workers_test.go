package workers

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
)

func newTestManager(t *testing.T) (*Manager, string) {
	t.Helper()
	dir := t.TempDir()
	auditLog, err := audit.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.Config{
		StateDir:   dir,
		Webroot:    filepath.Join(dir, "www"),
		AppUnitDir: filepath.Join(dir, "units"),
		WebRunAs:   "www",
		DryRun:     true,
	}
	return New(cfg, auditLog), dir
}

func TestWorkerCRUDAndLifecycleDryRun(t *testing.T) {
	mgr, dir := newTestManager(t)
	ctx := context.Background()
	domain := "example.com"

	// Empty list initially.
	list, err := mgr.List(ctx, domain)
	if err != nil {
		t.Fatalf("List empty: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("expected 0 workers, got %d", len(list))
	}

	// Create worker.
	created, err := mgr.Create(ctx, domain, CreateRequest{
		Name:        "queue-default",
		Command:     "php artisan queue:work --tries=3",
		NumProcs:    2,
		AutoRestart: true,
	})
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	if created.Name != "queue-default" {
		t.Errorf("Name = %q, want queue-default", created.Name)
	}
	if created.UnitName != "clouddeck-worker-example-com-queue-default.service" {
		t.Errorf("UnitName = %q, want clouddeck-worker-example-com-queue-default.service", created.UnitName)
	}
	if created.NumProcs != 2 {
		t.Errorf("NumProcs = %d, want 2", created.NumProcs)
	}
	if created.User != "www" {
		t.Errorf("User = %q, want www", created.User)
	}
	if !created.AutoRestart {
		t.Errorf("AutoRestart = false, want true")
	}
	if created.Directory != filepath.Join(dir, "www", domain) {
		t.Errorf("Directory = %q, want %q", created.Directory, filepath.Join(dir, "www", domain))
	}
	if created.Status != StatusActive {
		t.Errorf("Status = %q, want %q", created.Status, StatusActive)
	}

	// Verify unit file on disk.
	unitBytes, err := os.ReadFile(filepath.Join(dir, "units", created.UnitName))
	if err != nil {
		t.Fatalf("read unit file: %v", err)
	}
	unitStr := string(unitBytes)
	if !strings.Contains(unitStr, "Restart=always") {
		t.Errorf("unit missing Restart=always:\n%s", unitStr)
	}
	if !strings.Contains(unitStr, "User=www") {
		t.Errorf("unit missing User=www:\n%s", unitStr)
	}
	if !strings.Contains(unitStr, "while [ $i -le 2 ]") {
		t.Errorf("unit missing multi-proc loop:\n%s", unitStr)
	}

	// Duplicate create should conflict.
	if _, err := mgr.Create(ctx, domain, CreateRequest{
		Name:    "queue-default",
		Command: "php artisan queue:work",
	}); err == nil {
		t.Fatalf("expected conflict on duplicate create")
	} else if ae, ok := apierr.As(err); !ok || ae.Status != 409 {
		t.Fatalf("expected 409 conflict, got %v", err)
	}

	// List should return 1 worker.
	list, err = mgr.List(ctx, domain)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(list) != 1 || list[0].Name != "queue-default" {
		t.Fatalf("unexpected list: %+v", list)
	}

	// Actions: stop, start, restart.
	stopped, err := mgr.Action(ctx, domain, "queue-default", "stop")
	if err != nil {
		t.Fatalf("Action stop: %v", err)
	}
	if stopped.Status != StatusInactive {
		t.Errorf("after stop Status = %q, want inactive", stopped.Status)
	}

	restarted, err := mgr.Action(ctx, domain, "queue-default", "restart")
	if err != nil {
		t.Fatalf("Action restart: %v", err)
	}
	if restarted.Status != StatusActive {
		t.Errorf("after restart Status = %q, want active", restarted.Status)
	}

	// Logs in dry-run (from log file and fallback).
	logs, err := mgr.Logs(ctx, domain, "queue-default", 50)
	if err != nil {
		t.Fatalf("Logs: %v", err)
	}
	if len(logs) == 0 {
		t.Errorf("expected non-empty dry-run logs")
	}

	// Write a real log line and verify tailing works.
	logPath := mgr.logFilePath(domain, "queue-default")
	if err := os.WriteFile(logPath, []byte("line1\nline2\nline3\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	logs, err = mgr.Logs(ctx, domain, "queue-default", 2)
	if err != nil {
		t.Fatalf("Logs tail: %v", err)
	}
	if len(logs) != 2 || logs[0] != "line2" || logs[1] != "line3" {
		t.Errorf("unexpected tailed logs: %v", logs)
	}

	// Delete worker.
	if err := mgr.Delete(ctx, domain, "queue-default"); err != nil {
		t.Fatalf("Delete: %v", err)
	}
	list, err = mgr.List(ctx, domain)
	if err != nil {
		t.Fatalf("List after delete: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("expected 0 workers after delete, got %d", len(list))
	}
}

func TestWorkerValidation(t *testing.T) {
	mgr, _ := newTestManager(t)
	ctx := context.Background()

	if _, err := mgr.Create(ctx, "invalid", CreateRequest{Name: "w1", Command: "sleep 1"}); err == nil {
		t.Error("expected error for invalid domain")
	}
	if _, err := mgr.Create(ctx, "example.com", CreateRequest{Name: "Bad Name!", Command: "sleep 1"}); err == nil {
		t.Error("expected error for invalid worker name")
	}
	if _, err := mgr.Create(ctx, "example.com", CreateRequest{Name: "w1", Command: "echo a\necho b"}); err == nil {
		t.Error("expected error for newline in command")
	}
	if _, err := mgr.Action(ctx, "example.com", "w1", "kill"); err == nil {
		t.Error("expected error for invalid action")
	}
}
