package dbstudio

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/config"
)

func writeExecutable(t *testing.T, dir, name, body string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte(body), 0o755); err != nil {
		t.Fatalf("WriteFile(%s): %v", p, err)
	}
	return p
}

func TestCloneDatabaseValidationAndDryRun(t *testing.T) {
	ctx := context.Background()
	svc := New(config.Config{DryRun: true})

	cases := []struct {
		name    string
		engine  string
		source  string
		target  string
		wantErr string
	}{
		{"invalid_engine", "sqlite", "src_db", "dst_db", "invalid_engine"},
		{"empty_source", "mysql", "", "dst_db", "invalid_source"},
		{"bad_source", "mysql", "src;DROP", "dst_db", "invalid_source"},
		{"empty_target", "postgres", "src_db", "   ", "invalid_target"},
		{"bad_target", "postgres", "src_db", "dst/db", "invalid_target"},
		{"same_db", "mysql", "app_db", " app_db ", "same_database"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := svc.CloneDatabase(ctx, tc.engine, tc.source, tc.target)
			if err == nil {
				t.Fatalf("expected error %q, got nil", tc.wantErr)
			}
			var ae *apierr.Error
			if !errors.As(err, &ae) || ae.Code != tc.wantErr {
				t.Fatalf("got err=%v, want code %q", err, tc.wantErr)
			}
		})
	}

	resMySQL, err := svc.CloneDatabase(ctx, "mysql", "prod_db", "staging_db")
	if err != nil {
		t.Fatalf("DryRun mysql CloneDatabase error: %v", err)
	}
	if !resMySQL.DryRun || resMySQL.Engine != EngineMySQL || resMySQL.Method != "mysqldump" || resMySQL.Source != "prod_db" || resMySQL.Target != "staging_db" {
		t.Fatalf("unexpected DryRun mysql result: %+v", resMySQL)
	}

	resPG, err := svc.CloneDatabase(ctx, "postgres", "prod_db", "staging_db")
	if err != nil {
		t.Fatalf("DryRun postgres CloneDatabase error: %v", err)
	}
	if !resPG.DryRun || resPG.Engine != EnginePostgres || resPG.Method != "template" {
		t.Fatalf("unexpected DryRun postgres result: %+v", resPG)
	}
}

func TestCloneDatabaseMySQL(t *testing.T) {
	dir := t.TempDir()
	logFile := filepath.Join(dir, "mysql.log")
	dumpOut := filepath.Join(dir, "imported.sql")

	mysqlBin := writeExecutable(t, dir, "mysql", `#!/bin/sh
echo "mysql:$MYSQL_PWD:$*" >> "`+logFile+`"
if echo "$*" | grep -q "SELECT SCHEMA_NAME"; then
  echo "prod_db"
  if [ -f "`+filepath.Join(dir, "target_exists")+`" ]; then
    echo "clone_db"
  fi
  exit 0
fi
if echo "$*" | grep -q "CREATE DATABASE"; then
  exit 0
fi
cat > "`+dumpOut+`"
exit 0
`)

	dumpBin := writeExecutable(t, dir, "mysqldump", `#!/bin/sh
echo "mysqldump:$MYSQL_PWD:$*" >> "`+logFile+`"
echo "CREATE TABLE t1 (id INT);"
`)

	svc := New(config.Config{
		MySQLBin:      mysqlBin,
		MySQLDumpBin:  dumpBin,
		MySQLRootUser: "root",
		MySQLRootPass: "s3cret",
	})

	res, err := svc.CloneDatabase(context.Background(), "mysql", "prod_db", "clone_db")
	if err != nil {
		t.Fatalf("CloneDatabase mysql error: %v", err)
	}
	if res.Engine != EngineMySQL || res.Method != "mysqldump" || res.Source != "prod_db" || res.Target != "clone_db" {
		t.Fatalf("unexpected result: %+v", res)
	}

	imported, err := os.ReadFile(dumpOut)
	if err != nil {
		t.Fatalf("ReadFile(%s): %v", dumpOut, err)
	}
	if !strings.Contains(string(imported), "CREATE TABLE t1") {
		t.Fatalf("expected streamed mysqldump SQL, got %q", string(imported))
	}

	logged, err := os.ReadFile(logFile)
	if err != nil {
		t.Fatalf("ReadFile(%s): %v", logFile, err)
	}
	if !strings.Contains(string(logged), "mysqldump:s3cret:") || !strings.Contains(string(logged), "mysql:s3cret:") {
		t.Fatalf("expected MYSQL_PWD to be passed to mysql and mysqldump, got:\n%s", string(logged))
	}

	// Verify conflict when target already exists.
	if err := os.WriteFile(filepath.Join(dir, "target_exists"), []byte("1"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	_, err = svc.CloneDatabase(context.Background(), "mysql", "prod_db", "clone_db")
	var ae *apierr.Error
	if !errors.As(err, &ae) || ae.Status != http.StatusConflict || ae.Code != "database_exists" {
		t.Fatalf("expected 409 database_exists, got %v", err)
	}
}

func TestCloneDatabasePostgresTemplateAndFallback(t *testing.T) {
	dir := t.TempDir()
	importedFile := filepath.Join(dir, "pg_imported.sql")

	writeExecutable(t, dir, "psql", `#!/bin/sh
if echo "$*" | grep -q "SELECT datname FROM pg_database"; then
  echo "datname"
  echo "prod_db"
  exit 0
fi
if echo "$*" | grep -q "WITH TEMPLATE"; then
  if [ -f "`+filepath.Join(dir, "active_conns")+`" ]; then
    echo 'ERROR: source database "prod_db" is being accessed by other users' >&2
    exit 1
  fi
  exit 0
fi
if echo "$*" | grep -q "CREATE DATABASE"; then
  exit 0
fi
cat > "`+importedFile+`"
exit 0
`)

	writeExecutable(t, dir, "pg_dump", `#!/bin/sh
echo "CREATE TABLE pg_t1 (id int);"
`)

	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	svc := New(config.Config{})

	// 1. Template clone succeeds
	res, err := svc.CloneDatabase(context.Background(), "postgres", "prod_db", "clone_tmpl")
	if err != nil {
		t.Fatalf("CloneDatabase postgres template error: %v", err)
	}
	if res.Engine != EnginePostgres || res.Method != "template" {
		t.Fatalf("unexpected template result: %+v", res)
	}

	// 2. Active connections block template -> falls back to pg_dump -> psql
	if err := os.WriteFile(filepath.Join(dir, "active_conns"), []byte("1"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	res2, err := svc.CloneDatabase(context.Background(), "postgres", "prod_db", "clone_dump")
	if err != nil {
		t.Fatalf("CloneDatabase postgres fallback error: %v", err)
	}
	if res2.Engine != EnginePostgres || res2.Method != "pg_dump" {
		t.Fatalf("unexpected fallback result: %+v", res2)
	}
	imported, err := os.ReadFile(importedFile)
	if err != nil {
		t.Fatalf("ReadFile(%s): %v", importedFile, err)
	}
	if !strings.Contains(string(imported), "CREATE TABLE pg_t1") {
		t.Fatalf("expected streamed pg_dump SQL, got %q", string(imported))
	}
}
