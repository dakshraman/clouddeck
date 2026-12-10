package backup

import (
	"archive/zip"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/store"
)

func createTestZipArchive(t *testing.T, backupDir, id string, files map[string]string, dirs ...string) string {
	t.Helper()
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		t.Fatalf("MkdirAll backupDir: %v", err)
	}
	archivePath := filepath.Join(backupDir, id)
	f, err := os.Create(archivePath)
	if err != nil {
		t.Fatalf("Create archive: %v", err)
	}
	zw := zip.NewWriter(f)
	for _, d := range dirs {
		hdr := &zip.FileHeader{Name: strings.TrimSuffix(d, "/") + "/", Method: zip.Deflate}
		hdr.SetMode(os.ModeDir | 0o755)
		if _, err := zw.CreateHeader(hdr); err != nil {
			t.Fatalf("CreateHeader dir %s: %v", d, err)
		}
	}
	for name, body := range files {
		w, err := zw.Create(name)
		if err != nil {
			t.Fatalf("Create entry %s: %v", name, err)
		}
		if _, err := io.WriteString(w, body); err != nil {
			t.Fatalf("Write entry %s: %v", name, err)
		}
	}
	if err := zw.Close(); err != nil {
		t.Fatalf("Close zip writer: %v", err)
	}
	if err := f.Close(); err != nil {
		t.Fatalf("Close archive file: %v", err)
	}
	if _, err := writeChecksum(archivePath); err != nil {
		t.Fatalf("writeChecksum: %v", err)
	}
	return archivePath
}

func TestInspectArchive(t *testing.T) {
	h := newHarness(t, nil)
	id := "site-example.com-1700000001.zip"
	createTestZipArchive(t, h.cfg.BackupDir, id, map[string]string{
		"index.html":    "<h1>hello</h1>",
		"assets/app.js": "console.log(1);",
	}, "assets")

	entries, err := h.svc.InspectArchive(id)
	if err != nil {
		t.Fatalf("InspectArchive: %v", err)
	}
	if len(entries) != 3 {
		t.Fatalf("got %d entries, want 3: %+v", len(entries), entries)
	}

	byPath := map[string]ArchiveEntry{}
	for _, e := range entries {
		byPath[e.Path] = e
	}
	if !byPath["assets/"].IsDir {
		t.Errorf("assets/ IsDir = false, want true")
	}
	if byPath["index.html"].IsDir || byPath["index.html"].Size != int64(len("<h1>hello</h1>")) {
		t.Errorf("unexpected index.html entry: %+v", byPath["index.html"])
	}
	if byPath["assets/app.js"].IsDir || byPath["assets/app.js"].Size != int64(len("console.log(1);")) {
		t.Errorf("unexpected assets/app.js entry: %+v", byPath["assets/app.js"])
	}

	// Non-zip archive should be rejected.
	tarID := "site-example.com-1700000002.tar.gz"
	if err := os.WriteFile(filepath.Join(h.cfg.BackupDir, tarID), []byte("not-a-zip"), 0o600); err != nil {
		t.Fatalf("WriteFile tar: %v", err)
	}
	_, err = h.svc.InspectArchive(tarID)
	wantAPIError(t, err, http.StatusBadRequest, "unsupported_archive")

	// Missing archive should return 404.
	_, err = h.svc.InspectArchive("site-missing.com-1700000003.zip")
	wantAPIError(t, err, http.StatusNotFound, "backup_not_found")

	// Invalid ID should return 400.
	_, err = h.svc.InspectArchive("../bad.zip")
	wantAPIError(t, err, http.StatusBadRequest, "invalid_id")
}

func TestRestoreSelectiveWebrootAndAll(t *testing.T) {
	h := newHarness(t, nil)
	root := h.addSite("example.com")
	id := "site-example.com-1700000010.zip"
	createTestZipArchive(t, h.cfg.BackupDir, id, map[string]string{
		"index.html":    "<h1>restored</h1>",
		"sub/script.js": "alert(1);",
		"appdb.sql":     "CREATE TABLE t (id INT);",
	}, "sub")

	// Webroot-only restore must skip root .sql dump.
	task, err := h.svc.RestoreSelective(context.Background(), id, RestoreModeWebroot)
	if err != nil {
		t.Fatalf("RestoreSelective webroot: %v", err)
	}
	res := h.runTask(task)
	if res.Status != store.TaskSucceeded {
		t.Fatalf("webroot restore task status = %s, err = %v", res.Status, res.Error)
	}
	if _, err := os.Stat(filepath.Join(root, "index.html")); err != nil {
		t.Errorf("expected index.html in webroot: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "sub/script.js")); err != nil {
		t.Errorf("expected sub/script.js in webroot: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, "appdb.sql")); !os.IsNotExist(err) {
		t.Errorf("expected appdb.sql to be skipped in webroot mode, stat err = %v", err)
	}

	// Invalid mode rejected.
	_, err = h.svc.RestoreSelective(context.Background(), id, "bogus")
	wantAPIError(t, err, http.StatusBadRequest, "invalid_request")

	// Mode "all" restores everything.
	taskAll, err := h.svc.RestoreSelective(context.Background(), id, RestoreModeAll)
	if err != nil {
		t.Fatalf("RestoreSelective all: %v", err)
	}
	if res := h.runTask(taskAll); res.Status != store.TaskSucceeded {
		t.Fatalf("all restore task status = %s, err = %v", res.Status, res.Error)
	}
	if _, err := os.Stat(filepath.Join(root, "appdb.sql")); err != nil {
		t.Errorf("expected appdb.sql in mode all: %v", err)
	}
}

func TestRestoreSelectiveDatabaseFromSiteZip(t *testing.T) {
	binDir := t.TempDir()
	stdinCapture := filepath.Join(binDir, "captured.sql")
	fakeMySQL := filepath.Join(binDir, "mysql")
	script := "#!/bin/sh\n" +
		"if [ \"$3\" = \"-N\" ] || [ \"$2\" = \"-N\" ] || echo \"$*\" | grep -q \"SHOW DATABASES\"; then\n" +
		"  echo \"appdb\"\n" +
		"  exit 0\n" +
		"fi\n" +
		"cat > \"" + stdinCapture + "\"\n"
	if err := os.WriteFile(fakeMySQL, []byte(script), 0o755); err != nil {
		t.Fatalf("write fake mysql: %v", err)
	}

	h := newHarness(t, func(cfg *config.Config) {
		cfg.MySQLBin = fakeMySQL
	})
	h.addSite("example.com")

	// Site zip without .sql should return no_database_dump.
	noSQLID := "site-example.com-1700000011.zip"
	createTestZipArchive(t, h.cfg.BackupDir, noSQLID, map[string]string{
		"index.html": "<h1>no sql</h1>",
	})
	_, err := h.svc.RestoreSelective(context.Background(), noSQLID, RestoreModeDatabase)
	wantAPIError(t, err, http.StatusBadRequest, "no_database_dump")

	// Site zip with appdb.sql should feed SQL into fake mysql.
	withSQLID := "site-example.com-1700000012.zip"
	sqlContent := "INSERT INTO users VALUES (1);"
	createTestZipArchive(t, h.cfg.BackupDir, withSQLID, map[string]string{
		"index.html": "<h1>with sql</h1>",
		"appdb.sql":  sqlContent,
	})
	task, err := h.svc.RestoreSelective(context.Background(), withSQLID, RestoreModeDatabase)
	if err != nil {
		t.Fatalf("RestoreSelective database: %v", err)
	}
	res := h.runTask(task)
	if res.Status != store.TaskSucceeded {
		t.Fatalf("database restore status = %s, err = %v", res.Status, res.Error)
	}
	gotSQL, err := os.ReadFile(stdinCapture)
	if err != nil {
		t.Fatalf("read captured sql: %v", err)
	}
	if string(gotSQL) != sqlContent {
		t.Errorf("captured sql = %q, want %q", string(gotSQL), sqlContent)
	}

	// Database archive with mode "webroot" should be rejected.
	dbID := "database-appdb-1700000013.zip"
	createTestZipArchive(t, h.cfg.BackupDir, dbID, map[string]string{"appdb.sql": sqlContent})
	_, err = h.svc.RestoreSelective(context.Background(), dbID, RestoreModeWebroot)
	wantAPIError(t, err, http.StatusBadRequest, "invalid_mode")
}

func TestScheduledOffsiteS3Replication(t *testing.T) {
	var mu sync.Mutex
	var uploadedPaths []string
	var contentTypes []string

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodPut {
			mu.Lock()
			uploadedPaths = append(uploadedPaths, r.URL.Path)
			contentTypes = append(contentTypes, r.Header.Get("Content-Type"))
			mu.Unlock()
			w.WriteHeader(http.StatusOK)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	h := newHarness(t, nil)
	root := h.addSite("offsite.example.com")
	if err := os.WriteFile(filepath.Join(root, "index.html"), []byte("offsite"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}

	_, err := h.svc.SaveDestination(Destination{
		Name:      "Test R2",
		Provider:  "r2",
		Bucket:    "my-bucket",
		Region:    "auto",
		Endpoint:  srv.URL,
		AccessKey: "AKIA1234567890",
		SecretKey: "secret-key-value",
		Prefix:    "nightly",
	})
	if err != nil {
		t.Fatalf("SaveDestination: %v", err)
	}

	_, err = h.svc.SetSchedule(Schedule{
		Enabled:          true,
		Frequency:        "daily",
		Time:             "02:00",
		Keep:             5,
		IncludeDatabases: false,
	})
	if err != nil {
		t.Fatalf("SetSchedule: %v", err)
	}

	started, err := h.svc.RunScheduledNow()
	if err != nil {
		t.Fatalf("RunScheduledNow: %v", err)
	}
	if started != 1 {
		t.Fatalf("started = %d, want 1", started)
	}
	h.eng.Wait()

	mu.Lock()
	defer mu.Unlock()
	if len(uploadedPaths) != 1 {
		t.Fatalf("uploadedPaths = %v, want 1 upload", uploadedPaths)
	}
	if !strings.HasPrefix(uploadedPaths[0], "/my-bucket/nightly/site-offsite.example.com-") || !strings.HasSuffix(uploadedPaths[0], ".zip") {
		t.Errorf("unexpected S3 upload path: %q", uploadedPaths[0])
	}
	if contentTypes[0] != "application/zip" {
		t.Errorf("Content-Type = %q, want application/zip", contentTypes[0])
	}
}
