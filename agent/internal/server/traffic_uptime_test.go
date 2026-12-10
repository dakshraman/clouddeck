package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/tasks"
	"clouddeck/agent/internal/traffic"
	"clouddeck/agent/internal/uptime"
)

func setupTrafficUptimeServer(t *testing.T, domain string) *Server {
	t.Helper()
	dir := t.TempDir()
	logDir := filepath.Join(dir, "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	access := `1.2.3.4 - - [10/Dec/2026:07:00:01 +0000] "GET /api/ping HTTP/1.1" 200 64 "-" "curl/8.0" 0.025` + "\n" +
		`5.6.7.8 - - [10/Dec/2026:07:00:02 +0000] "GET /boom HTTP/1.1" 500 128 "-" "curl/8.0" 0.350` + "\n"
	if err := os.WriteFile(filepath.Join(logDir, domain+".access.log"), []byte(access), 0o644); err != nil {
		t.Fatal(err)
	}

	st, err := store.Open(filepath.Join(dir, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateSite(store.Site{Domain: domain, Root: filepath.Join(dir, "www", domain)}); err != nil {
		t.Fatal(err)
	}
	eng := tasks.New(st, context.Background())

	return &Server{
		cfg: config.Config{
			LogDir:   logDir,
			StateDir: dir,
			DryRun:   true,
		},
		eng: eng,
	}
}

func TestTrafficAndUptimeHandlers(t *testing.T) {
	domain := "example.com"
	s := setupTrafficUptimeServer(t, domain)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/sites/{domain}/traffic", s.handleGetSiteTraffic)
	mux.HandleFunc("GET /v1/sites/{domain}/uptime", s.handleGetSiteUptime)
	mux.HandleFunc("POST /v1/sites/{domain}/uptime/check", s.handleCheckSiteUptime)
	mux.HandleFunc("GET /v1/uptime/summary", s.handleGetUptimeSummary)

	t.Run("GET traffic", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/v1/sites/example.com/traffic?statusClass=5xx", nil)
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
		}
		var rep traffic.TrafficReport
		if err := json.Unmarshal(rec.Body.Bytes(), &rep); err != nil {
			t.Fatal(err)
		}
		if rep.TotalRequests != 2 || rep.Error5xxCount != 1 || len(rep.Requests) != 1 {
			t.Fatalf("unexpected traffic report: %+v", rep)
		}
	})

	t.Run("POST uptime check and GET uptime + summary", func(t *testing.T) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/v1/sites/example.com/uptime/check", nil)
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("POST check status = %d, want 200: %s", rec.Code, rec.Body.String())
		}
		var rep uptime.SiteReport
		if err := json.Unmarshal(rec.Body.Bytes(), &rep); err != nil {
			t.Fatal(err)
		}
		if !rep.Up || len(rep.Checks) != 1 {
			t.Fatalf("unexpected uptime report: %+v", rep)
		}

		// GET uptime
		rec2 := httptest.NewRecorder()
		mux.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/v1/sites/example.com/uptime", nil))
		if rec2.Code != http.StatusOK {
			t.Fatalf("GET uptime status = %d, want 200", rec2.Code)
		}

		// GET summary
		rec3 := httptest.NewRecorder()
		mux.ServeHTTP(rec3, httptest.NewRequest(http.MethodGet, "/v1/uptime/summary", nil))
		if rec3.Code != http.StatusOK {
			t.Fatalf("GET summary status = %d, want 200", rec3.Code)
		}
		var sum uptime.SummaryReport
		if err := json.Unmarshal(rec3.Body.Bytes(), &sum); err != nil {
			t.Fatal(err)
		}
		if sum.TotalSites != 1 || sum.UpCount != 1 {
			t.Fatalf("unexpected summary: %+v", sum)
		}
	})
}
