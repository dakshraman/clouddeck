package server

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/backup"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/sites"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/tasks"
)

func TestServerInspectAndSelectiveRestore(t *testing.T) {
	dir := t.TempDir()
	stateDir := filepath.Join(dir, "state")
	backupDir := filepath.Join(dir, "backups")
	webroot := filepath.Join(dir, "www")
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		t.Fatalf("MkdirAll: %v", err)
	}

	st, err := store.Open(stateDir)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	auditLog, err := audit.Open(stateDir)
	if err != nil {
		t.Fatalf("audit.Open: %v", err)
	}
	cfg := config.Config{
		BackupDir: backupDir,
		StateDir:  stateDir,
		Webroot:   webroot,
	}
	eng := tasks.New(st, context.Background())
	siteSvc := sites.New(st, eng, auditLog, cfg)
	bSvc := backup.New(cfg, eng, siteSvc, auditLog)

	siteRoot := filepath.Join(webroot, "mysite.com")
	if err := os.MkdirAll(siteRoot, 0o755); err != nil {
		t.Fatalf("MkdirAll siteRoot: %v", err)
	}
	now := store.Now()
	if err := st.CreateSite(store.Site{
		Domain: "mysite.com", Root: siteRoot, PHPVersion: "none",
		Status: store.SiteActive, CreatedAt: now, UpdatedAt: now,
	}); err != nil {
		t.Fatalf("CreateSite: %v", err)
	}

	archiveID := "site-mysite.com-1700000100.zip"
	archivePath := filepath.Join(backupDir, archiveID)
	f, err := os.Create(archivePath)
	if err != nil {
		t.Fatalf("Create: %v", err)
	}
	zw := zip.NewWriter(f)
	w, _ := zw.Create("index.html")
	_, _ = io.WriteString(w, "<h1>hi</h1>")
	zw.Close()
	f.Close()

	raw, _ := os.ReadFile(archivePath)
	sum := sha256.Sum256(raw)
	_ = os.WriteFile(archivePath+".sha256", []byte(hex.EncodeToString(sum[:])+"\n"), 0o600)

	s := &Server{
		cfg:     cfg,
		backups: bSvc,
		audit:   auditLog,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/backups/{id}/contents", s.handleInspectBackupArchive)
	mux.HandleFunc("POST /v1/backups/{id}/restore-selective", s.handleRestoreBackupSelective)

	// 1. Inspect contents
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/v1/backups/"+archiveID+"/contents", nil)
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET contents status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	var inspectRes struct {
		ID      string                `json:"id"`
		Entries []backup.ArchiveEntry `json:"entries"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &inspectRes); err != nil {
		t.Fatalf("unmarshal inspect: %v", err)
	}
	if inspectRes.ID != archiveID || len(inspectRes.Entries) != 1 || inspectRes.Entries[0].Path != "index.html" {
		t.Fatalf("unexpected inspect response: %+v", inspectRes)
	}

	// 2. Selective restore (webroot)
	rec2 := httptest.NewRecorder()
	req2 := httptest.NewRequest(http.MethodPost, "/v1/backups/"+archiveID+"/restore-selective", bytes.NewBufferString(`{"mode":"webroot"}`))
	req2.Header.Set("Content-Type", "application/json")
	mux.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusAccepted {
		t.Fatalf("POST restore-selective status = %d, want 202: %s", rec2.Code, rec2.Body.String())
	}
	eng.Wait()
}
