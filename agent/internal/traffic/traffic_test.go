package traffic

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/store"
)

func setupTestTraffic(t *testing.T, domain, accessLog, errorLog string) *Service {
	t.Helper()
	dir := t.TempDir()
	logDir := filepath.Join(dir, "logs")
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if accessLog != "" {
		if err := os.WriteFile(filepath.Join(logDir, domain+".access.log"), []byte(accessLog), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if errorLog != "" {
		if err := os.WriteFile(filepath.Join(logDir, domain+".error.log"), []byte(errorLog), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	st, err := store.Open(filepath.Join(dir, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateSite(store.Site{Domain: domain, Root: filepath.Join(dir, "www", domain)}); err != nil {
		t.Fatal(err)
	}

	return New(config.Config{LogDir: logDir}, st)
}

func TestInspectParsesAccessAndErrorLogs(t *testing.T) {
	domain := "example.com"
	access := "" +
		`192.168.1.10 - - [10/Dec/2026:07:00:01 +0000] "GET / HTTP/1.1" 200 1024 "-" "Mozilla/5.0" 0.012` + "\n" +
		`192.168.1.11 - - [10/Dec/2026:07:00:02 +0000] "POST /api/login HTTP/1.1" 401 256 "https://example.com" "curl/8.0" 0.045` + "\n" +
		`10.0.0.5 - - [10/Dec/2026:07:00:03 +0000] "GET /wp-admin/admin-ajax.php?action=slow HTTP/1.1" 502 512 "-" "Mozilla/5.0" rt=1.250` + "\n" +
		`10.0.0.6 - - [10/Dec/2026:07:00:04 +0000] "GET /api/search?q=test HTTP/1.1" 200 2048 "-" "Mozilla/5.0"` + "\n" +
		`203.0.113.9 - - [10/Dec/2026:07:00:05 +0000] "GET /missing HTTP/1.1" 404 128 "-" "Bot/1.0" 0.008` + "\n" +
		`10.0.0.5 - - [10/Dec/2026:07:00:06 +0000] "GET /wp-admin/admin-ajax.php?action=slow HTTP/1.1" 500 512 "-" "Mozilla/5.0" 0.850` + "\n"

	errLog := `2026/12/10 07:00:03 [error] 1234#1234: *99 upstream prematurely closed connection while reading response header from upstream, client: 10.0.0.5, server: example.com, request: "GET /wp-admin/admin-ajax.php?action=slow HTTP/1.1", host: "example.com"` + "\n"

	svc := setupTestTraffic(t, domain, access, errLog)
	report, err := svc.Inspect(context.Background(), domain, InspectOptions{})
	if err != nil {
		t.Fatalf("Inspect failed: %v", err)
	}

	if report.TotalRequests != 6 {
		t.Fatalf("TotalRequests = %d, want 6", report.TotalRequests)
	}
	if report.Error5xxCount != 2 {
		t.Fatalf("Error5xxCount = %d, want 2", report.Error5xxCount)
	}
	if report.Error4xxCount != 2 {
		t.Fatalf("Error4xxCount = %d, want 2", report.Error4xxCount)
	}
	if report.P95LatencyMs != 1250 {
		t.Fatalf("P95LatencyMs = %v, want 1250", report.P95LatencyMs)
	}
	if len(report.TopSlowEndpoints) == 0 {
		t.Fatal("expected TopSlowEndpoints to be non-empty")
	}
	top := report.TopSlowEndpoints[0]
	if top.Method != "GET" || top.Path != "/wp-admin/admin-ajax.php" {
		t.Fatalf("top slow endpoint = %s %s, want GET /wp-admin/admin-ajax.php", top.Method, top.Path)
	}
	if top.Count != 2 || top.ErrorCount != 2 {
		t.Fatalf("top slow endpoint count=%d err=%d, want 2/2", top.Count, top.ErrorCount)
	}
	if top.MaxLatencyMs != 1250 {
		t.Fatalf("top MaxLatencyMs = %v, want 1250", top.MaxLatencyMs)
	}

	// Fallback latency (line 4 has no request_time)
	var foundFallback bool
	for _, r := range report.Requests {
		if r.Path == "/api/search?q=test" {
			foundFallback = true
			if r.LatencyMs != 0 {
				t.Fatalf("fallback LatencyMs = %v, want 0", r.LatencyMs)
			}
		}
	}
	if !foundFallback {
		t.Fatal("expected /api/search?q=test in requests")
	}

	if len(report.RecentErrors) != 1 {
		t.Fatalf("RecentErrors = %d, want 1", len(report.RecentErrors))
	}
	if report.RecentErrors[0].IP != "10.0.0.5" || report.RecentErrors[0].Level != "error" {
		t.Fatalf("unexpected error entry: %+v", report.RecentErrors[0])
	}
}

func TestInspectFilters(t *testing.T) {
	domain := "example.com"
	access := "" +
		`192.168.1.10 - - [10/Dec/2026:07:00:01 +0000] "GET /ok HTTP/1.1" 200 100 "-" "Mozilla" 0.010` + "\n" +
		`192.168.1.11 - - [10/Dec/2026:07:00:02 +0000] "POST /bad HTTP/1.1" 400 100 "-" "Mozilla" 0.050` + "\n" +
		`192.168.1.12 - - [10/Dec/2026:07:00:03 +0000] "GET /slow-500 HTTP/1.1" 500 100 "-" "Mozilla" 0.500` + "\n" +
		`192.168.1.13 - - [10/Dec/2026:07:00:04 +0000] "GET /fast-503 HTTP/1.1" 503 100 "-" "Mozilla" 0.020` + "\n"

	svc := setupTestTraffic(t, domain, access, "")

	t.Run("statusClass 5xx", func(t *testing.T) {
		rep, err := svc.Inspect(context.Background(), domain, InspectOptions{StatusClass: "5xx"})
		if err != nil {
			t.Fatal(err)
		}
		if len(rep.Requests) != 2 {
			t.Fatalf("got %d requests, want 2", len(rep.Requests))
		}
		// Summary totals remain across all logs
		if rep.TotalRequests != 4 {
			t.Fatalf("TotalRequests = %d, want 4", rep.TotalRequests)
		}
	})

	t.Run("statusClass 4xx", func(t *testing.T) {
		rep, err := svc.Inspect(context.Background(), domain, InspectOptions{StatusClass: "4xx"})
		if err != nil {
			t.Fatal(err)
		}
		if len(rep.Requests) != 1 || rep.Requests[0].Status != 400 {
			t.Fatalf("unexpected 4xx requests: %+v", rep.Requests)
		}
	})

	t.Run("statusClass 2xx", func(t *testing.T) {
		rep, err := svc.Inspect(context.Background(), domain, InspectOptions{StatusClass: "2xx"})
		if err != nil {
			t.Fatal(err)
		}
		if len(rep.Requests) != 1 || rep.Requests[0].Status != 200 {
			t.Fatalf("unexpected 2xx requests: %+v", rep.Requests)
		}
	})

	t.Run("minLatencyMs", func(t *testing.T) {
		rep, err := svc.Inspect(context.Background(), domain, InspectOptions{MinLatencyMs: 100})
		if err != nil {
			t.Fatal(err)
		}
		if len(rep.Requests) != 1 || rep.Requests[0].Path != "/slow-500" {
			t.Fatalf("unexpected slow requests: %+v", rep.Requests)
		}
	})

	t.Run("query q", func(t *testing.T) {
		rep, err := svc.Inspect(context.Background(), domain, InspectOptions{Query: "192.168.1.11"})
		if err != nil {
			t.Fatal(err)
		}
		if len(rep.Requests) != 1 || rep.Requests[0].Path != "/bad" {
			t.Fatalf("unexpected query requests: %+v", rep.Requests)
		}
	})

	t.Run("invalid statusClass", func(t *testing.T) {
		if _, err := svc.Inspect(context.Background(), domain, InspectOptions{StatusClass: "9xx"}); err == nil {
			t.Fatal("expected error for invalid statusClass")
		}
	})
}

func TestInspectMissingLogsAndMissingSite(t *testing.T) {
	svc := setupTestTraffic(t, "empty.com", "", "")
	rep, err := svc.Inspect(context.Background(), "empty.com", InspectOptions{})
	if err != nil {
		t.Fatalf("expected no error for missing logs, got %v", err)
	}
	if rep.TotalRequests != 0 || len(rep.Requests) != 0 {
		t.Fatalf("expected empty report, got %+v", rep)
	}

	if _, err := svc.Inspect(context.Background(), "unknown.com", InspectOptions{}); err == nil {
		t.Fatal("expected not found error for unknown site")
	}
	if _, err := svc.Inspect(context.Background(), "bad domain", InspectOptions{}); err == nil {
		t.Fatal("expected bad request error for invalid domain")
	}
}
