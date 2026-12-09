package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"clouddeck/agent/internal/doctor"
)

func TestDoctorDBAndStreamLogsEndpoints(t *testing.T) {
	s, _, dir := newTestDoctorServer(t)

	mux := http.NewServeMux()
	mux.HandleFunc("POST /v1/sites/{domain}/doctor/db-check", s.handleCheckSiteDB)
	mux.HandleFunc("POST /v1/sites/{domain}/doctor/db-repair", s.handleRepairSiteDB)
	mux.HandleFunc("GET /v1/sites/{domain}/logs/stream", s.handleStreamSiteLogs)
	handler := s.authenticated(mux)

	siteRoot := filepath.Join(dir, "www", "example.com")
	if err := os.WriteFile(filepath.Join(siteRoot, ".env"), []byte("DB_CONNECTION=mysql\nDB_HOST=127.0.0.1\nDB_DATABASE=exdb\nDB_USERNAME=exuser\nDB_PASSWORD=expass\n"), 0o644); err != nil {
		t.Fatalf("write .env: %v", err)
	}

	// 1. POST /v1/sites/example.com/doctor/db-check
	req := httptest.NewRequest(http.MethodPost, "/v1/sites/example.com/doctor/db-check", nil)
	req.Header.Set("X-CloudDeck-Agent-Token", "test-token")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)

	if rr.Code != http.StatusOK {
		t.Fatalf("db-check expected 200, got %d: %s", rr.Code, rr.Body.String())
	}
	var dbRes doctor.DBCheckResult
	if err := json.NewDecoder(rr.Body).Decode(&dbRes); err != nil {
		t.Fatalf("decode db-check: %v", err)
	}
	if !dbRes.Detected || dbRes.Engine != "mysql" || dbRes.Database != "exdb" || !dbRes.Connected {
		t.Errorf("unexpected db-check result: %+v", dbRes)
	}

	// 2. POST /v1/sites/example.com/doctor/db-repair
	reqRepair := httptest.NewRequest(http.MethodPost, "/v1/sites/example.com/doctor/db-repair", nil)
	reqRepair.Header.Set("X-CloudDeck-Agent-Token", "test-token")
	rrRepair := httptest.NewRecorder()
	handler.ServeHTTP(rrRepair, reqRepair)

	if rrRepair.Code != http.StatusOK {
		t.Fatalf("db-repair expected 200, got %d: %s", rrRepair.Code, rrRepair.Body.String())
	}
	var repairRes doctor.DBCheckResult
	if err := json.NewDecoder(rrRepair.Body).Decode(&repairRes); err != nil {
		t.Fatalf("decode db-repair: %v", err)
	}
	if !repairRes.Connected {
		t.Errorf("expected connected=true after dry-run repair, got %+v", repairRes)
	}

	// 3. GET /v1/sites/example.com/logs/stream?source=nginx-error
	_ = os.MkdirAll(s.cfg.LogDir, 0o755)
	logPath := filepath.Join(s.cfg.LogDir, "example.com.error.log")
	_ = os.WriteFile(logPath, []byte("2026/12/09 [error] initial line\n"), 0o644)

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	reqStream := httptest.NewRequest(http.MethodGet, "/v1/sites/example.com/logs/stream?source=nginx-error", nil).WithContext(ctx)
	reqStream.Header.Set("X-CloudDeck-Agent-Token", "test-token")
	rrStream := httptest.NewRecorder()
	handler.ServeHTTP(rrStream, reqStream)

	if rrStream.Code != http.StatusOK {
		t.Fatalf("logs stream expected 200, got %d: %s", rrStream.Code, rrStream.Body.String())
	}
	if ct := rrStream.Header().Get("Content-Type"); !strings.Contains(ct, "text/event-stream") {
		t.Errorf("expected text/event-stream Content-Type, got %q", ct)
	}
	if !strings.Contains(rrStream.Body.String(), "data: 2026/12/09 [error] initial line\n\n") {
		t.Errorf("expected SSE data line in body, got %q", rrStream.Body.String())
	}

	// 4. Invalid source returns 400
	reqBad := httptest.NewRequest(http.MethodGet, "/v1/sites/example.com/logs/stream?source=bogus", nil)
	reqBad.Header.Set("X-CloudDeck-Agent-Token", "test-token")
	rrBad := httptest.NewRecorder()
	handler.ServeHTTP(rrBad, reqBad)
	if rrBad.Code != http.StatusBadRequest {
		t.Errorf("expected 400 for invalid source, got %d", rrBad.Code)
	}
}
