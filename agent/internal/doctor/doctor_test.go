package doctor

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/store"
)

func TestDiagnoseSite(t *testing.T) {
	tmpDir := t.TempDir()
	docRoot := filepath.Join(tmpDir, "public_html")
	_ = os.MkdirAll(docRoot, 0o755)

	site := store.Site{
		Domain:     "health.test",
		Root:       docRoot,
		PHPVersion: "8.3",
	}

	svc := New(config.Config{DryRun: true}, nil)
	ctx := context.Background()

	diag := svc.DiagnoseSite(ctx, site)
	if diag.Domain != "health.test" {
		t.Errorf("expected domain health.test, got %s", diag.Domain)
	}
	if diag.HealthScore < 50 {
		t.Errorf("expected reasonable health score, got %d", diag.HealthScore)
	}

	// Test remediation dry run
	msg, err := svc.FixSiteIssue(ctx, site, "fix_permissions")
	if err != nil {
		t.Fatalf("FixSiteIssue failed: %v", err)
	}
	if msg == "" {
		t.Errorf("expected remediation message")
	}

	msgExt, err := svc.FixSiteIssue(ctx, site, "install_extension")
	if err != nil {
		t.Fatalf("FixSiteIssue install_extension failed: %v", err)
	}
	if msgExt == "" {
		t.Errorf("expected install_extension message")
	}
}

func TestDiagnoseWordPressAndLaravelExtensions(t *testing.T) {
	tmpDir := t.TempDir()
	docRoot := filepath.Join(tmpDir, "wordpress")
	_ = os.MkdirAll(docRoot, 0o755)
	_ = os.WriteFile(filepath.Join(docRoot, "wp-config.php"), []byte("<?php // DB_HOST localhost:3306"), 0o644)

	site := store.Site{
		Domain:     "wp.test",
		Root:       docRoot,
		PHPVersion: "8.4",
	}

	svc := New(config.Config{DryRun: true}, nil)
	ctx := context.Background()

	diag := svc.DiagnoseSite(ctx, site)
	if diag.Domain != "wp.test" {
		t.Errorf("expected wp.test, got %s", diag.Domain)
	}

	// Test Laravel
	docRootLaravel := filepath.Join(tmpDir, "laravel")
	_ = os.MkdirAll(docRootLaravel, 0o755)
	_ = os.WriteFile(filepath.Join(docRootLaravel, ".env"), []byte("APP_ENV=production"), 0o644)

	siteLaravel := store.Site{
		Domain:     "laravel.test",
		Root:       docRootLaravel,
		PHPVersion: "8.4",
	}

	diagLaravel := svc.DiagnoseSite(ctx, siteLaravel)
	if diagLaravel.Domain != "laravel.test" {
		t.Errorf("expected laravel.test, got %s", diagLaravel.Domain)
	}
}

func TestDiagnoseServer(t *testing.T) {
	svc := New(config.Config{DryRun: true}, nil)
	ctx := context.Background()

	diag := svc.DiagnoseServer(ctx)
	if diag.HealthScore < 0 || diag.HealthScore > 100 {
		t.Errorf("invalid server health score: %d", diag.HealthScore)
	}

	msg, err := svc.FixServerIssue(ctx, "clean_apt_cache")
	if err != nil {
		t.Fatalf("FixServerIssue failed: %v", err)
	}
	if msg == "" {
		t.Errorf("expected remediation message")
	}
}

func TestInvestigateLogs(t *testing.T) {
	svc := New(config.Config{DryRun: true}, nil)
	ctx := context.Background()
	site := store.Site{
		Domain:     "example.com",
		Root:       "/var/www/example.com",
		PHPVersion: "8.3",
	}

	// 1. Permission error
	permLog := "2026/11/20 04:00:00 [error] 1234#0: *1 open() \"/var/www/example.com/index.php\" failed (13: Permission denied)"
	inv, err := svc.InvestigateLogs(ctx, site, permLog)
	if err != nil {
		t.Fatalf("InvestigateLogs: %v", err)
	}
	if inv.FixType != "fix_permissions" {
		t.Errorf("expected fix_permissions, got %q", inv.FixType)
	}

	// 2. Gateway / PHP-FPM error
	fpmLog := "2026/11/20 04:00:00 [error] 1234#0: *1 connect() to unix:/run/php/php8.3-fpm.sock failed (111: Connection refused) while connecting to upstream"
	invFpm, err := svc.InvestigateLogs(ctx, site, fpmLog)
	if err != nil {
		t.Fatalf("InvestigateLogs: %v", err)
	}
	if invFpm.FixType != "restart_php" {
		t.Errorf("expected restart_php, got %q", invFpm.FixType)
	}

	// 3. Missing extension error
	extLog := "PHP Fatal error:  Uncaught Error: Class 'PDO' not found in /var/www/example.com/db.php:10"
	invExt, err := svc.InvestigateLogs(ctx, site, extLog)
	if err != nil {
		t.Fatalf("InvestigateLogs: %v", err)
	}
	if invExt.FixType != "install_extension" {
		t.Errorf("expected install_extension, got %q", invExt.FixType)
	}

	// 4. MySQL auth error
	dbLog := "SQLSTATE[HY000] [1045] Access denied for user 'wp_user'@'localhost' (using password: YES)"
	invDb, err := svc.InvestigateLogs(ctx, site, dbLog)
	if err != nil {
		t.Fatalf("InvestigateLogs: %v", err)
	}
	if invDb.FixType != "fix_db_socket" {
		t.Errorf("expected fix_db_socket, got %q", invDb.FixType)
	}

	// 5. Read log file from disk
	tmpDir := t.TempDir()
	logFile := filepath.Join(tmpDir, "example.com.error.log")
	_ = os.WriteFile(logFile, []byte("PHP Warning: test warning line 1\nPHP Warning: test warning line 2\n"), 0o644)

	diskSvc := New(config.Config{LogDir: tmpDir, DryRun: true}, nil)
	invDisk, err := diskSvc.InvestigateLogs(ctx, site, "")
	if err != nil {
		t.Fatalf("InvestigateLogs disk: %v", err)
	}
	if invDisk.LinesRead != 2 {
		t.Errorf("expected 2 lines read from disk, got %d", invDisk.LinesRead)
	}
}

func TestCheckSiteDB_DotEnvAndWPConfig(t *testing.T) {
	tmpDir := t.TempDir()

	// 1. Laravel .env (MySQL)
	laravelRoot := filepath.Join(tmpDir, "laravel.test")
	_ = os.MkdirAll(laravelRoot, 0o755)
	_ = os.WriteFile(filepath.Join(laravelRoot, ".env"), []byte(`
APP_NAME=Laravel
DB_CONNECTION=mysql
DB_HOST=127.0.0.1
DB_PORT=3306
DB_DATABASE="laravel_db"
DB_USERNAME='laravel_user'
DB_PASSWORD="secret#pass"
`), 0o644)

	svc := New(config.Config{Webroot: tmpDir, DryRun: true}, nil)
	ctx := context.Background()

	res := svc.CheckSiteDB(ctx, "laravel.test")
	if !res.Detected {
		t.Fatalf("expected .env DB to be detected")
	}
	if res.Engine != "mysql" || res.Host != "127.0.0.1" || res.Database != "laravel_db" || res.Username != "laravel_user" {
		t.Errorf("unexpected .env CheckSiteDB result: %+v", res)
	}
	if !res.Connected {
		t.Errorf("expected DryRun connected=true, got false (err=%s)", res.Error)
	}

	// 2. Laravel .env (Postgres)
	pgRoot := filepath.Join(tmpDir, "pg.test")
	_ = os.MkdirAll(pgRoot, 0o755)
	_ = os.WriteFile(filepath.Join(pgRoot, ".env"), []byte("DB_CONNECTION=pgsql\nDB_HOST=localhost\nDB_DATABASE=pgdb\nDB_USERNAME=pguser\nDB_PASSWORD=pgpass\n"), 0o644)
	pgRes := svc.CheckSiteDB(ctx, "pg.test")
	if !pgRes.Detected || pgRes.Engine != "postgres" || pgRes.Database != "pgdb" || pgRes.Username != "pguser" {
		t.Errorf("unexpected postgres .env result: %+v", pgRes)
	}

	// 3. WordPress wp-config.php in public_html
	wpRoot := filepath.Join(tmpDir, "wp.test", "public_html")
	_ = os.MkdirAll(wpRoot, 0o755)
	_ = os.WriteFile(filepath.Join(wpRoot, "wp-config.php"), []byte(`<?php
define( 'DB_NAME', 'wp_site_db' );
define( 'DB_USER', 'wp_site_user' );
define( 'DB_PASSWORD', 'wp_pass' );
define( 'DB_HOST', 'localhost:3306' );
`), 0o644)

	wpRes := svc.CheckSiteDB(ctx, "wp.test")
	if !wpRes.Detected {
		t.Fatalf("expected wp-config.php DB to be detected")
	}
	if wpRes.Engine != "mysql" || wpRes.Host != "localhost" || wpRes.Database != "wp_site_db" || wpRes.Username != "wp_site_user" {
		t.Errorf("unexpected wp-config.php result: %+v", wpRes)
	}

	// 4. Site with no DB config
	emptyRoot := filepath.Join(tmpDir, "static.test")
	_ = os.MkdirAll(emptyRoot, 0o755)
	emptyRes := svc.CheckSiteDB(ctx, "static.test")
	if emptyRes.Detected {
		t.Errorf("expected Detected=false for static site, got %+v", emptyRes)
	}
}

func TestCheckAndRepairSiteDB_WithFakeMySQL(t *testing.T) {
	tmpDir := t.TempDir()
	siteRoot := filepath.Join(tmpDir, "app.test")
	_ = os.MkdirAll(siteRoot, 0o755)
	_ = os.WriteFile(filepath.Join(siteRoot, ".env"), []byte("DB_CONNECTION=mysql\nDB_HOST=127.0.0.1\nDB_DATABASE=appdb\nDB_USERNAME=appuser\nDB_PASSWORD=apppass\n"), 0o644)

	repairedMarker := filepath.Join(tmpDir, "repaired")
	fakeMySQL := filepath.Join(tmpDir, "mysql")
	script := "#!/bin/sh\n" +
		"for arg in \"$@\"; do\n" +
		"  if [ \"$arg\" = \"root\" ]; then\n" +
		"    touch \"" + repairedMarker + "\"\n" +
		"    exit 0\n" +
		"  fi\n" +
		"done\n" +
		"if [ -f \"" + repairedMarker + "\" ] && [ \"$MYSQL_PWD\" = \"apppass\" ]; then\n" +
		"  exit 0\n" +
		"fi\n" +
		"echo 'ERROR 1045 (28000): Access denied for user' >&2\n" +
		"exit 1\n"
	if err := os.WriteFile(fakeMySQL, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake mysql: %v", err)
	}

	svc := New(config.Config{
		Webroot:       tmpDir,
		MySQLBin:      fakeMySQL,
		MySQLRootUser: "root",
		DryRun:        false,
	}, nil)
	ctx := context.Background()

	res := svc.CheckSiteDB(ctx, "app.test")
	if !res.Detected || res.Connected || !res.CanRepair {
		t.Fatalf("expected failed check with CanRepair=true, got %+v", res)
	}

	repaired, err := svc.RepairSiteDB(ctx, "app.test")
	if err != nil {
		t.Fatalf("RepairSiteDB failed: %v", err)
	}
	if !repaired.Connected || repaired.CanRepair {
		t.Errorf("expected connected=true, canRepair=false after repair, got %+v", repaired)
	}
}
