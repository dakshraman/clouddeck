package uptime

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"clouddeck/agent/internal/alerts"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/store"
)

func setupTestUptime(t *testing.T, dryRun bool, domains ...string) (*Service, *store.Store, string) {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range domains {
		if err := st.CreateSite(store.Site{Domain: d, Root: filepath.Join(dir, "www", d)}); err != nil {
			t.Fatal(err)
		}
	}
	cfg := config.Config{
		StateDir: dir,
		DryRun:   dryRun,
	}
	svc := New(cfg, st, nil)
	return svc, st, dir
}

func TestCheckSiteHistoryCapAndPercent(t *testing.T) {
	svc, _, _ := setupTestUptime(t, false, "example.com")

	var call int
	svc.probeFn = func(_ context.Context, _ store.Site) CheckRecord {
		call++
		up := call%5 != 0 // 4 up, 1 down
		code := 200
		errMsg := ""
		if !up {
			code = 502
			errMsg = "HTTP 502"
		}
		return CheckRecord{
			Timestamp:  time.Now().UTC(),
			StatusCode: code,
			LatencyMs:  int64(10 + call),
			Up:         up,
			Error:      errMsg,
		}
	}

	// Run 35 checks; only last 30 should be retained.
	var lastRep SiteReport
	for i := 0; i < 35; i++ {
		rep, err := svc.CheckSite(context.Background(), "example.com")
		if err != nil {
			t.Fatalf("CheckSite %d failed: %v", i, err)
		}
		lastRep = rep
	}

	if len(lastRep.Checks) != maxChecks {
		t.Fatalf("len(Checks) = %d, want %d", len(lastRep.Checks), maxChecks)
	}
	// Calls 6..35: multiples of 5 are 10,15,20,25,30,35 -> 6 downs, 24 ups -> 80%
	if lastRep.UptimePercent != 80 {
		t.Fatalf("UptimePercent = %v, want 80", lastRep.UptimePercent)
	}
	if lastRep.Up {
		t.Fatal("expected latest check (call 35) to be down")
	}

	// Verify GetReport matches
	got, err := svc.GetReport("example.com")
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Checks) != maxChecks || got.UptimePercent != 80 {
		t.Fatalf("GetReport mismatch: %+v", got)
	}
}

func TestSummaryAndSSL(t *testing.T) {
	svc, st, _ := setupTestUptime(t, false, "up.example.com", "down.example.com", "idle.example.com")
	// Enable SSL on up.example.com
	_ = st.UpdateSite("up.example.com", func(s *store.Site) {
		s.SSL.Enabled = true
	})

	svc.probeFn = func(_ context.Context, s store.Site) CheckRecord {
		if s.Domain == "down.example.com" {
			return CheckRecord{Timestamp: time.Now().UTC(), StatusCode: 500, LatencyMs: 50, Up: false, Error: "HTTP 500"}
		}
		return CheckRecord{Timestamp: time.Now().UTC(), StatusCode: 200, LatencyMs: 15, Up: true}
	}
	svc.sslFn = func(_ context.Context, _ string) *int {
		days := 42
		return &days
	}

	if _, err := svc.CheckSite(context.Background(), "up.example.com"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.CheckSite(context.Background(), "down.example.com"); err != nil {
		t.Fatal(err)
	}

	sum, err := svc.Summary(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if sum.TotalSites != 3 || sum.UpCount != 1 || sum.DownCount != 1 || sum.UnknownCount != 1 {
		t.Fatalf("unexpected summary counts: %+v", sum)
	}

	rep, err := svc.GetReport("up.example.com")
	if err != nil {
		t.Fatal(err)
	}
	if rep.SSLDaysLeft == nil || *rep.SSLDaysLeft != 42 {
		t.Fatalf("SSLDaysLeft = %v, want 42", rep.SSLDaysLeft)
	}
}

func TestAlertTransitions(t *testing.T) {
	var mu sync.Mutex
	var received []alerts.Alert

	hook := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var a alerts.Alert
		if err := json.NewDecoder(r.Body).Decode(&a); err == nil {
			mu.Lock()
			received = append(received, a)
			mu.Unlock()
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer hook.Close()

	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := st.CreateSite(store.Site{Domain: "alert.example.com", Root: filepath.Join(dir, "www")}); err != nil {
		t.Fatal(err)
	}

	cfg := config.Config{StateDir: dir, DryRun: false}
	alertSvc := alerts.New(cfg, nil)
	if err := alertSvc.UpdateConfig(context.Background(), alerts.Config{
		Enabled:         true,
		CooldownMinutes: 1,
		Channels: alerts.ChannelsConfig{
			Webhook: alerts.WebhookConfig{Enabled: true, URL: hook.URL},
		},
	}); err != nil {
		t.Fatal(err)
	}

	svc := New(cfg, st, alertSvc)
	nextUp := true
	svc.probeFn = func(_ context.Context, _ store.Site) CheckRecord {
		code := 200
		errMsg := ""
		if !nextUp {
			code = 503
			errMsg = "HTTP 503"
		}
		return CheckRecord{
			Timestamp:  time.Now().UTC(),
			StatusCode: code,
			LatencyMs:  20,
			Up:         nextUp,
			Error:      errMsg,
		}
	}

	// 1. Initial UP (no transition)
	if _, err := svc.CheckSite(context.Background(), "alert.example.com"); err != nil {
		t.Fatal(err)
	}
	// 2. UP -> DOWN (triggers alert)
	nextUp = false
	if _, err := svc.CheckSite(context.Background(), "alert.example.com"); err != nil {
		t.Fatal(err)
	}

	mu.Lock()
	countAfterDown := len(received)
	mu.Unlock()
	if countAfterDown != 1 {
		t.Fatalf("expected 1 alert after up->down, got %d", countAfterDown)
	}
	if received[0].Severity != "critical" {
		t.Fatalf("expected critical severity, got %q", received[0].Severity)
	}
}

func TestStartStopAndDryRun(t *testing.T) {
	// DryRun=true should not run background checks
	drySvc, _, _ := setupTestUptime(t, true, "dry.example.com")
	drySvc.tickerInterval = 10 * time.Millisecond
	var dryCalls int
	var mu sync.Mutex
	drySvc.probeFn = func(_ context.Context, _ store.Site) CheckRecord {
		mu.Lock()
		dryCalls++
		mu.Unlock()
		return CheckRecord{Timestamp: time.Now().UTC(), StatusCode: 200, Up: true}
	}
	drySvc.Start()
	time.Sleep(35 * time.Millisecond)
	drySvc.Stop()

	mu.Lock()
	if dryCalls != 0 {
		t.Fatalf("expected 0 background calls in DryRun, got %d", dryCalls)
	}
	mu.Unlock()

	// DryRun=false should run background checks until Stop()
	liveSvc, _, _ := setupTestUptime(t, false, "live.example.com")
	liveSvc.tickerInterval = 15 * time.Millisecond
	var liveCalls int
	liveSvc.probeFn = func(_ context.Context, _ store.Site) CheckRecord {
		mu.Lock()
		liveCalls++
		mu.Unlock()
		return CheckRecord{Timestamp: time.Now().UTC(), StatusCode: 200, Up: true}
	}
	liveSvc.Start()
	time.Sleep(50 * time.Millisecond)
	liveSvc.Stop()

	mu.Lock()
	if liveCalls == 0 {
		t.Fatal("expected >=1 background calls when DryRun=false")
	}
	mu.Unlock()
}
