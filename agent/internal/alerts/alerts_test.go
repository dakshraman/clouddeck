package alerts

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"clouddeck/agent/internal/config"
)

func TestAlertsConfigAndDispatch(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Config{StateDir: dir}
	svc := New(cfg, nil)
	ctx := context.Background()

	// 1. Check default config
	initial := svc.GetConfig()
	if initial.CooldownMinutes != 15 || initial.Thresholds.CPUPercent != 85 {
		t.Fatalf("unexpected initial config: %+v", initial)
	}

	// 2. Setup mock webhook server
	var receivedPayload []byte
	var receivedSig string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		receivedPayload, _ = io.ReadAll(r.Body)
		receivedSig = r.Header.Get("X-CloudDeck-Signature")
		w.WriteHeader(http.StatusOK)
	}))
	defer server.Close()

	// 3. Update config with enabled webhook
	secret := "secret-key-123"
	updated := Config{
		Enabled:         true,
		CooldownMinutes: 10,
		Thresholds: ThresholdsConfig{
			CPUPercent:  90,
			RAMPercent:  95,
			DiskPercent: 95,
			ServiceDown: true,
		},
		Channels: ChannelsConfig{
			Webhook: WebhookConfig{
				Enabled: true,
				URL:     server.URL,
				Secret:  secret,
			},
		},
	}
	if err := svc.UpdateConfig(ctx, updated); err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}

	// Verify persistence by loading in new service instance
	svc2 := New(cfg, nil)
	loaded := svc2.GetConfig()
	if loaded.Thresholds.CPUPercent != 90 || loaded.Channels.Webhook.URL != server.URL {
		t.Fatalf("persisted config mismatch: %+v", loaded)
	}

	// 4. Dispatch Alert
	alert := Alert{
		Type:      "cpu",
		Severity:  "critical",
		Title:     "CPU Spike Alert",
		Message:   "CPU utilization reached 94%",
		Timestamp: time.Now(),
	}
	results := svc2.Dispatch(ctx, alert)
	if results["webhook"] != "sent" {
		t.Fatalf("expected webhook sent, got: %+v", results)
	}

	// Verify HMAC signature
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write(receivedPayload)
	expectedSig := hex.EncodeToString(mac.Sum(nil))
	if receivedSig != expectedSig {
		t.Fatalf("signature mismatch: got %q, want %q", receivedSig, expectedSig)
	}

	// 5. Test Cooldown Suppression
	suppressed := svc2.Dispatch(ctx, alert)
	if suppressed["status"] != "suppressed_by_cooldown" {
		t.Fatalf("expected suppressed_by_cooldown, got: %+v", suppressed)
	}

	// 6. Test DryRun Test Alert
	svcDry := New(config.Config{StateDir: dir, DryRun: true}, nil)
	testRes, err := svcDry.Test(ctx, "webhook")
	if err != nil {
		t.Fatalf("test alert failed: %v", err)
	}
	if testRes["status"] != "dry-run: alert test passed" {
		t.Fatalf("expected dry-run passed, got: %+v", testRes)
	}
}

func TestDiscordAndSlackFormatting(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Config{StateDir: dir}
	svc := New(cfg, nil)
	ctx := context.Background()

	var discordBody map[string]any
	var slackBody map[string]any

	discordServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &discordBody)
		w.WriteHeader(http.StatusOK)
	}))
	defer discordServer.Close()

	slackServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(body, &slackBody)
		w.WriteHeader(http.StatusOK)
	}))
	defer slackServer.Close()

	conf := Config{
		Enabled: true,
		Channels: ChannelsConfig{
			Discord: DiscordConfig{
				Enabled:    true,
				WebhookURL: discordServer.URL,
			},
			Slack: SlackConfig{
				Enabled:    true,
				WebhookURL: slackServer.URL,
			},
		},
	}
	if err := svc.UpdateConfig(ctx, conf); err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}

	alert := Alert{
		Type:      "cpu",
		Severity:  "critical",
		Title:     "High CPU Alert",
		Message:   "CPU usage at 98%",
		Metrics:   map[string]any{"cpu": "98%"},
		Timestamp: time.Now(),
	}

	results := svc.Dispatch(ctx, alert)
	if results["discord"] != "sent" || results["slack"] != "sent" {
		t.Fatalf("expected discord and slack sent, got: %+v", results)
	}

	// Verify Discord Embeds
	embeds, ok := discordBody["embeds"].([]any)
	if !ok || len(embeds) == 0 {
		t.Fatalf("expected discord embeds, got: %+v", discordBody)
	}
	firstEmbed := embeds[0].(map[string]any)
	if firstEmbed["title"] != "High CPU Alert" {
		t.Errorf("discord title = %v, want High CPU Alert", firstEmbed["title"])
	}
	if firstEmbed["color"] != float64(0xef4444) { // red for critical
		t.Errorf("discord color = %v, want red 0xef4444", firstEmbed["color"])
	}
	fields, ok := firstEmbed["fields"].([]any)
	if !ok || len(fields) < 2 {
		t.Fatalf("expected discord embed fields, got: %+v", firstEmbed)
	}

	// Verify Slack Blocks
	blocks, ok := slackBody["blocks"].([]any)
	if !ok || len(blocks) == 0 {
		t.Fatalf("expected slack blocks, got: %+v", slackBody)
	}
	headerBlock := blocks[0].(map[string]any)
	if headerBlock["type"] != "header" {
		t.Errorf("expected slack header block, got: %+v", headerBlock)
	}

	// Test targeted channel testing
	testRes, err := svc.Test(ctx, "discord")
	if err != nil {
		t.Fatalf("test discord failed: %v", err)
	}
	if testRes["discord"] != "sent" {
		t.Errorf("expected discord sent in test, got: %+v", testRes)
	}
}

func writeTestCert(t *testing.T, dir, domain string, notAfter time.Time) {
	t.Helper()
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	tmpl := x509.Certificate{
		SerialNumber: big.NewInt(1),
		Subject:      pkix.Name{CommonName: domain},
		NotBefore:    notAfter.Add(-30 * 24 * time.Hour),
		NotAfter:     notAfter,
	}
	der, err := x509.CreateCertificate(rand.Reader, &tmpl, &tmpl, &priv.PublicKey, priv)
	if err != nil {
		t.Fatalf("create cert: %v", err)
	}
	certDir := filepath.Join(dir, domain)
	if err := os.MkdirAll(certDir, 0o755); err != nil {
		t.Fatalf("mkdir certDir: %v", err)
	}
	pemBytes := pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der})
	if err := os.WriteFile(filepath.Join(certDir, "cert.pem"), pemBytes, 0o644); err != nil {
		t.Fatalf("write cert: %v", err)
	}
}

func TestCheckThresholdsAndCooldown(t *testing.T) {
	dir := t.TempDir()
	var webhookHits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		webhookHits.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	svc := New(config.Config{StateDir: dir}, nil)
	ctx := context.Background()
	if err := svc.UpdateConfig(ctx, Config{
		Enabled: true,
		Channels: ChannelsConfig{
			Webhook: WebhookConfig{Enabled: true, URL: srv.URL},
		},
	}); err != nil {
		t.Fatalf("UpdateConfig: %v", err)
	}

	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	svc.nowFn = func() time.Time { return now }

	// Prepare fake /proc/meminfo (95% RAM, 92% Swap)
	memFile := filepath.Join(dir, "meminfo")
	memContent := "MemTotal:       1000000 kB\nMemAvailable:     50000 kB\nSwapTotal:       500000 kB\nSwapFree:         40000 kB\n"
	if err := os.WriteFile(memFile, []byte(memContent), 0o644); err != nil {
		t.Fatalf("write meminfo: %v", err)
	}
	svc.memInfoPath = memFile

	// Prepare fake disk > 85%
	svc.diskUsageFn = func() (float64, uint64, uint64, error) {
		return 88.5, 1000, 885, nil
	}

	// Prepare fake services: nginx down, mariadb running, others not installed
	svc.serviceActiveFn = func(_ context.Context, name string) (bool, bool) {
		switch name {
		case "nginx":
			return true, false
		case "mariadb":
			return true, true
		default:
			return false, false
		}
	}

	// Prepare fake SSL certs: one expiring in 5 days, one in 60 days
	leDir := filepath.Join(dir, "letsencrypt", "live")
	writeTestCert(t, leDir, "expiring.example.com", now.Add(5*24*time.Hour))
	writeTestCert(t, leDir, "healthy.example.com", now.Add(60*24*time.Hour))
	svc.letsEncryptGlob = filepath.Join(leDir, "*", "cert.pem")

	// First check: should find disk, memory, swap, nginx, expiring.example.com (5 findings)
	res := svc.CheckThresholds(ctx)
	if res.Healthy {
		t.Fatalf("expected unhealthy result, got healthy")
	}
	if len(res.Findings) != 5 {
		t.Fatalf("expected 5 findings, got %d: %+v", len(res.Findings), res.Findings)
	}
	if res.AlertsDispatched != 5 {
		t.Errorf("expected 5 alerts dispatched, got %d", res.AlertsDispatched)
	}
	if webhookHits.Load() != 5 {
		t.Errorf("expected 5 webhook hits, got %d", webhookHits.Load())
	}

	// Second check 1 hour later: should still report 5 findings, all suppressed by 6h cooldown
	now = now.Add(1 * time.Hour)
	res2 := svc.CheckThresholds(ctx)
	if len(res2.Findings) != 5 {
		t.Fatalf("expected 5 findings on repeat check, got %d", len(res2.Findings))
	}
	if res2.AlertsDispatched != 0 {
		t.Errorf("expected 0 alerts dispatched during cooldown, got %d", res2.AlertsDispatched)
	}
	for _, f := range res2.Findings {
		if !f.Cooldown || f.AlertSent {
			t.Errorf("expected finding %s to be in cooldown, got %+v", f.Key, f)
		}
	}

	// Third check 6 hours later (total 7h): cooldown expired, should dispatch again
	now = now.Add(6 * time.Hour)
	res3 := svc.CheckThresholds(ctx)
	if res3.AlertsDispatched != 5 {
		t.Errorf("expected 5 alerts dispatched after cooldown, got %d", res3.AlertsDispatched)
	}
	if webhookHits.Load() != 10 {
		t.Errorf("expected 10 total webhook hits, got %d", webhookHits.Load())
	}
}

func TestCheckThresholdsHealthy(t *testing.T) {
	dir := t.TempDir()
	svc := New(config.Config{StateDir: dir, DryRun: true}, nil)
	memFile := filepath.Join(dir, "meminfo")
	_ = os.WriteFile(memFile, []byte("MemTotal: 1000000 kB\nMemAvailable: 500000 kB\nSwapTotal: 100000 kB\nSwapFree: 90000 kB\n"), 0o644)
	svc.memInfoPath = memFile
	svc.diskUsageFn = func() (float64, uint64, uint64, error) { return 42.0, 1000, 420, nil }
	svc.serviceActiveFn = func(_ context.Context, _ string) (bool, bool) { return false, false }
	svc.letsEncryptGlob = filepath.Join(dir, "nonexistent", "*", "cert.pem")

	res := svc.CheckThresholds(context.Background())
	if !res.Healthy || len(res.Findings) != 0 {
		t.Fatalf("expected healthy with 0 findings, got %+v", res)
	}
	// Start should be a no-op in DryRun
	svc.Start()
	svc.Stop()
}
