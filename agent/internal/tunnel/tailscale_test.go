package tunnel

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/config"
)

func TestParseTailscaleStatusJSON_Running(t *testing.T) {
	raw := []byte(`{
		"BackendState": "Running",
		"AuthURL": "",
		"Self": {
			"HostName": "clouddeck-android",
			"DNSName": "clouddeck-android.tail1234.ts.net.",
			"TailscaleIPs": ["100.89.12.34", "fd7a:115c:a1e0::1234"]
		},
		"Peer": {
			"node1": {"HostName": "laptop"},
			"node2": {"HostName": "phone"}
		}
	}`)

	st, err := parseTailscaleStatusJSON(raw, true)
	if err != nil {
		t.Fatalf("parseTailscaleStatusJSON error: %v", err)
	}
	if !st.Installed || !st.DaemonRunning || !st.Connected {
		t.Errorf("expected Installed, DaemonRunning, Connected true, got %+v", st)
	}
	if st.BackendState != "Running" {
		t.Errorf("BackendState = %q, want Running", st.BackendState)
	}
	if st.IPv4 != "100.89.12.34" {
		t.Errorf("IPv4 = %q, want 100.89.12.34", st.IPv4)
	}
	if st.IPv6 != "fd7a:115c:a1e0::1234" {
		t.Errorf("IPv6 = %q, want fd7a:115c:a1e0::1234", st.IPv6)
	}
	if st.DNSName != "clouddeck-android.tail1234.ts.net" {
		t.Errorf("DNSName = %q, want clouddeck-android.tail1234.ts.net", st.DNSName)
	}
	if st.Hostname != "clouddeck-android" {
		t.Errorf("Hostname = %q, want clouddeck-android", st.Hostname)
	}
	if st.Peers != 2 {
		t.Errorf("Peers = %d, want 2", st.Peers)
	}
	if !st.UserspaceMode {
		t.Errorf("UserspaceMode = false, want true")
	}
}

func TestParseTailscaleStatusJSON_NeedsLogin(t *testing.T) {
	raw := []byte(`{
		"BackendState": "NeedsLogin",
		"AuthURL": "https://login.tailscale.com/a/abc123",
		"Self": {
			"HostName": "my-server",
			"DNSName": "",
			"TailscaleIPs": []
		},
		"Peer": {}
	}`)

	st, err := parseTailscaleStatusJSON(raw, false)
	if err != nil {
		t.Fatalf("parseTailscaleStatusJSON error: %v", err)
	}
	if st.Connected {
		t.Errorf("expected Connected=false for NeedsLogin")
	}
	if st.BackendState != "NeedsLogin" {
		t.Errorf("BackendState = %q, want NeedsLogin", st.BackendState)
	}
	if st.AuthURL != "https://login.tailscale.com/a/abc123" {
		t.Errorf("AuthURL = %q, want https://login.tailscale.com/a/abc123", st.AuthURL)
	}
	if st.UserspaceMode {
		t.Errorf("UserspaceMode = true, want false")
	}
}

func TestTailscaleDryRunLifecycle(t *testing.T) {
	svc := New(config.Config{DryRun: true})
	ctx := context.Background()

	// Initial status
	st := svc.GetTailscaleStatus(ctx)
	if !st.Installed {
		t.Errorf("expected Installed=true in DryRun")
	}
	if st.Connected {
		t.Errorf("expected Connected=false initially")
	}

	// Funnel before connect should return 400
	if _, err := svc.SetTailscaleFunnel(ctx, 2083, true); err == nil {
		t.Fatal("expected error enabling funnel before connect")
	} else if apiErr, ok := apierr.As(err); !ok || apiErr.Status != 400 {
		t.Errorf("expected 400 api error, got %v", err)
	}

	// Install in DryRun
	if err := svc.InstallTailscale(ctx); err != nil {
		t.Fatalf("InstallTailscale DryRun error: %v", err)
	}

	// Up in DryRun
	st, err := svc.UpTailscale(ctx, "tskey-auth-test", "my-node", true)
	if err != nil {
		t.Fatalf("UpTailscale DryRun error: %v", err)
	}
	if !st.Connected || !st.DaemonRunning || st.BackendState != "Running" {
		t.Errorf("unexpected status after UpTailscale: %+v", st)
	}
	if st.Hostname != "my-node" {
		t.Errorf("Hostname = %q, want my-node", st.Hostname)
	}
	if st.DNSName != "my-node.tailnet.ts.net" {
		t.Errorf("DNSName = %q, want my-node.tailnet.ts.net", st.DNSName)
	}
	if st.IPv4 == "" {
		t.Errorf("expected non-empty IPv4")
	}

	// Enable Funnel
	st, err = svc.SetTailscaleFunnel(ctx, 2083, true)
	if err != nil {
		t.Fatalf("SetTailscaleFunnel enable error: %v", err)
	}
	if !st.FunnelEnabled || st.FunnelURL != "https://my-node.tailnet.ts.net" {
		t.Errorf("unexpected funnel status after enable: %+v", st)
	}

	// Disable Funnel
	st, err = svc.SetTailscaleFunnel(ctx, 2083, false)
	if err != nil {
		t.Fatalf("SetTailscaleFunnel disable error: %v", err)
	}
	if st.FunnelEnabled || st.FunnelURL != "" {
		t.Errorf("unexpected funnel status after disable: %+v", st)
	}

	// Down
	if err := svc.DownTailscale(ctx); err != nil {
		t.Fatalf("DownTailscale error: %v", err)
	}
	st = svc.GetTailscaleStatus(ctx)
	if st.Connected || st.BackendState != "Stopped" {
		t.Errorf("expected disconnected status after DownTailscale, got %+v", st)
	}
}

func TestTailscaleMockScript(t *testing.T) {
	tempDir := t.TempDir()
	scriptPath := filepath.Join(tempDir, "mock-tailscale")
	script := `#!/bin/sh
if [ "$1" = "status" ] && [ "$2" = "--json" ]; then
  echo '{"BackendState":"Running","Self":{"HostName":"mock-host","DNSName":"mock-host.tailnet.ts.net.","TailscaleIPs":["100.64.1.2"]},"Peer":{"p1":{}}}'
  exit 0
fi
if [ "$1" = "funnel" ] && [ "$2" = "status" ]; then
  echo '{"AllowFunnel":{"mock-host.tailnet.ts.net:443":true}}'
  exit 0
fi
exit 0
`
	if err := os.WriteFile(scriptPath, []byte(script), 0o755); err != nil {
		t.Fatalf("failed to write mock script: %v", err)
	}

	SetTailscaleBinaryPath(scriptPath)
	t.Cleanup(func() { SetTailscaleBinaryPath("") })

	svc := New(config.Config{DryRun: false})
	ctx := context.Background()

	st := svc.GetTailscaleStatus(ctx)
	if !st.Installed || !st.DaemonRunning || !st.Connected {
		t.Fatalf("expected connected status from mock script, got %+v", st)
	}
	if st.IPv4 != "100.64.1.2" {
		t.Errorf("IPv4 = %q, want 100.64.1.2", st.IPv4)
	}
	if !st.FunnelEnabled || st.FunnelURL != "https://mock-host.tailnet.ts.net" {
		t.Errorf("expected FunnelEnabled=true and FunnelURL, got %+v", st)
	}

	st, err := svc.UpTailscale(ctx, "tskey-123", "mock-host", true)
	if err != nil {
		t.Fatalf("UpTailscale mock script error: %v", err)
	}
	if !st.Connected {
		t.Errorf("expected Connected=true after UpTailscale")
	}

	st, err = svc.SetTailscaleFunnel(ctx, 2083, true)
	if err != nil {
		t.Fatalf("SetTailscaleFunnel mock script error: %v", err)
	}
	if !st.FunnelEnabled {
		t.Errorf("expected FunnelEnabled=true")
	}

	if err := svc.DownTailscale(ctx); err != nil {
		t.Fatalf("DownTailscale mock script error: %v", err)
	}
}
