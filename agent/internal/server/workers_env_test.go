package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/envvault"
	"clouddeck/agent/internal/workers"
)

func TestServerWorkersAndEnvEndpoints(t *testing.T) {
	dir := t.TempDir()
	auditLog, err := audit.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.Config{
		StateDir:         dir,
		Webroot:          filepath.Join(dir, "www"),
		AppUnitDir:       filepath.Join(dir, "units"),
		WebRunAs:         "www",
		DryRun:           true,
		AllowInsecureDev: true,
	}

	s := &Server{
		cfg:   cfg,
		audit: auditLog,
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/sites/{domain}/workers", s.handleListSiteWorkers)
	mux.HandleFunc("POST /v1/sites/{domain}/workers", s.handleCreateSiteWorker)
	mux.HandleFunc("POST /v1/sites/{domain}/workers/{name}/{action}", s.handleActionSiteWorker)
	mux.HandleFunc("DELETE /v1/sites/{domain}/workers/{name}", s.handleDeleteSiteWorker)
	mux.HandleFunc("GET /v1/sites/{domain}/workers/{name}/logs", s.handleSiteWorkerLogs)
	mux.HandleFunc("GET /v1/sites/{domain}/env", s.handleGetSiteEnv)
	mux.HandleFunc("PUT /v1/sites/{domain}/env", s.handleSaveSiteEnv)
	mux.HandleFunc("GET /v1/sites/{domain}/env/history", s.handleListSiteEnvHistory)
	mux.HandleFunc("POST /v1/sites/{domain}/env/rollback", s.handleRollbackSiteEnv)

	// 1. Create worker
	createBody, _ := json.Marshal(workers.CreateRequest{
		Name:        "horizon",
		Command:     "php artisan horizon",
		NumProcs:    1,
		AutoRestart: true,
	})
	req := httptest.NewRequest(http.MethodPost, "/v1/sites/example.com/workers", bytes.NewReader(createBody))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /workers = %d, body: %s", rec.Code, rec.Body.String())
	}

	// 2. List workers
	req = httptest.NewRequest(http.MethodGet, "/v1/sites/example.com/workers", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /workers = %d, body: %s", rec.Code, rec.Body.String())
	}

	// 3. Action stop
	req = httptest.NewRequest(http.MethodPost, "/v1/sites/example.com/workers/horizon/stop", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /workers/horizon/stop = %d, body: %s", rec.Code, rec.Body.String())
	}

	// 4. Worker logs
	req = httptest.NewRequest(http.MethodGet, "/v1/sites/example.com/workers/horizon/logs?lines=25", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /workers/horizon/logs = %d, body: %s", rec.Code, rec.Body.String())
	}

	// 5. Delete worker
	req = httptest.NewRequest(http.MethodDelete, "/v1/sites/example.com/workers/horizon", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("DELETE /workers/horizon = %d, body: %s", rec.Code, rec.Body.String())
	}

	// 6. Save .env
	raw := "APP_NAME=CloudDeck\nAPP_ENV=production\n"
	saveEnvBody, _ := json.Marshal(map[string]any{
		"raw":            raw,
		"reloadServices": true,
	})
	req = httptest.NewRequest(http.MethodPut, "/v1/sites/example.com/env", bytes.NewReader(saveEnvBody))
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("PUT /env = %d, body: %s", rec.Code, rec.Body.String())
	}

	// 7. Get .env
	req = httptest.NewRequest(http.MethodGet, "/v1/sites/example.com/env", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /env = %d, body: %s", rec.Code, rec.Body.String())
	}
	var envRes envvault.EnvData
	if err := json.NewDecoder(rec.Body).Decode(&envRes); err != nil {
		t.Fatal(err)
	}
	if !envRes.Exists || len(envRes.Entries) != 2 {
		t.Fatalf("unexpected env response: %+v", envRes)
	}

	// 8. List env history
	req = httptest.NewRequest(http.MethodGet, "/v1/sites/example.com/env/history", nil)
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /env/history = %d, body: %s", rec.Code, rec.Body.String())
	}
	var histRes struct {
		Revisions []envvault.Revision `json:"revisions"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&histRes); err != nil {
		t.Fatal(err)
	}
	if len(histRes.Revisions) != 1 {
		t.Fatalf("expected 1 revision, got %d", len(histRes.Revisions))
	}

	// 9. Rollback env
	rbBody, _ := json.Marshal(map[string]string{"revisionId": histRes.Revisions[0].ID})
	req = httptest.NewRequest(http.MethodPost, "/v1/sites/example.com/env/rollback", bytes.NewReader(rbBody))
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("POST /env/rollback = %d, body: %s", rec.Code, rec.Body.String())
	}
}
