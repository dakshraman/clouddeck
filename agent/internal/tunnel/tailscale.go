package tunnel

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/apierr"
)

// TailscaleStatus represents the current state of Tailscale on this host.
type TailscaleStatus struct {
	Installed     bool   `json:"installed"`
	DaemonRunning bool   `json:"daemonRunning"`
	Connected     bool   `json:"connected"`
	BackendState  string `json:"backendState"`
	IPv4          string `json:"ipv4,omitempty"`
	IPv6          string `json:"ipv6,omitempty"`
	DNSName       string `json:"dnsName,omitempty"`
	Hostname      string `json:"hostname,omitempty"`
	AuthURL       string `json:"authUrl,omitempty"`
	FunnelEnabled bool   `json:"funnelEnabled"`
	FunnelURL     string `json:"funnelUrl,omitempty"`
	Peers         int    `json:"peers"`
	UserspaceMode bool   `json:"userspaceMode"`
	Error         string `json:"error,omitempty"`
}

// tailscaleDryRunState holds simulated Tailscale state per *Service when DryRun is true.
type tailscaleDryRunState struct {
	status TailscaleStatus
}

var (
	tailscaleDryMu     sync.Mutex
	tailscaleDryStates = make(map[*Service]*tailscaleDryRunState)

	// tailscaleBinaryOverride allows unit tests to override binary lookup without modifying Service.
	tailscaleBinMu       sync.RWMutex
	tailscaleBinOverride string
)

func getDryRunTailscaleState(s *Service) *tailscaleDryRunState {
	tailscaleDryMu.Lock()
	defer tailscaleDryMu.Unlock()

	st, ok := tailscaleDryStates[s]
	if !ok {
		st = &tailscaleDryRunState{
			status: TailscaleStatus{
				Installed:     true,
				DaemonRunning: false,
				Connected:     false,
				BackendState:  "Stopped",
				UserspaceMode: !hasTunDevice(),
			},
		}
		tailscaleDryStates[s] = st
	}
	return st
}

// SetTailscaleBinaryPath sets a custom tailscale binary path (used in tests).
func SetTailscaleBinaryPath(path string) {
	tailscaleBinMu.Lock()
	defer tailscaleBinMu.Unlock()
	tailscaleBinOverride = path
}

func hasTunDevice() bool {
	info, err := os.Stat("/dev/net/tun")
	if err != nil {
		return false
	}
	return !info.IsDir()
}

func resolveTailscaleBinary() (string, error) {
	tailscaleBinMu.RLock()
	override := tailscaleBinOverride
	tailscaleBinMu.RUnlock()

	if override != "" {
		if info, err := os.Stat(override); err == nil && !info.IsDir() {
			return override, nil
		}
		return "", fmt.Errorf("tailscale binary not found at %s", override)
	}

	if p, err := exec.LookPath("tailscale"); err == nil {
		return p, nil
	}

	candidates := []string{
		"/usr/bin/tailscale",
		"/usr/local/bin/tailscale",
		"/data/data/com.termux/files/usr/bin/tailscale",
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c, nil
		}
	}
	return "", fmt.Errorf("tailscale binary not found")
}

func resolveTailscaledBinary() (string, error) {
	if p, err := exec.LookPath("tailscaled"); err == nil {
		return p, nil
	}
	candidates := []string{
		"/usr/sbin/tailscaled",
		"/usr/bin/tailscaled",
		"/usr/local/sbin/tailscaled",
		"/usr/local/bin/tailscaled",
		"/data/data/com.termux/files/usr/bin/tailscaled",
	}
	for _, c := range candidates {
		if info, err := os.Stat(c); err == nil && !info.IsDir() {
			return c, nil
		}
	}
	return "", fmt.Errorf("tailscaled binary not found")
}

func isTermuxEnv() bool {
	if os.Getenv("TERMUX_VERSION") != "" {
		return true
	}
	if _, err := os.Stat("/data/data/com.termux/files/usr/bin/pkg"); err == nil {
		return true
	}
	return false
}

// tailscaleStatusJSON mirrors the relevant fields of `tailscale status --json`.
type tailscaleStatusJSON struct {
	BackendState string `json:"BackendState"`
	AuthURL      string `json:"AuthURL"`
	Self         *struct {
		HostName     string   `json:"HostName"`
		DNSName      string   `json:"DNSName"`
		TailscaleIPs []string `json:"TailscaleIPs"`
	} `json:"Self"`
	Peer map[string]json.RawMessage `json:"Peer"`
}

// parseTailscaleStatusJSON parses the JSON output of `tailscale status --json`.
func parseTailscaleStatusJSON(raw []byte, userspaceMode bool) (TailscaleStatus, error) {
	var parsed tailscaleStatusJSON
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return TailscaleStatus{}, fmt.Errorf("parse tailscale status json: %w", err)
	}

	st := TailscaleStatus{
		Installed:     true,
		DaemonRunning: true,
		BackendState:  parsed.BackendState,
		Connected:     parsed.BackendState == "Running",
		AuthURL:       strings.TrimSpace(parsed.AuthURL),
		Peers:         len(parsed.Peer),
		UserspaceMode: userspaceMode,
	}

	if parsed.Self != nil {
		st.Hostname = strings.TrimSpace(parsed.Self.HostName)
		st.DNSName = strings.TrimSuffix(strings.TrimSpace(parsed.Self.DNSName), ".")
		for _, ip := range parsed.Self.TailscaleIPs {
			ip = strings.TrimSpace(ip)
			if ip == "" {
				continue
			}
			if strings.Contains(ip, ":") {
				if st.IPv6 == "" {
					st.IPv6 = ip
				}
			} else if st.IPv4 == "" {
				st.IPv4 = ip
			}
		}
	}

	return st, nil
}

// GetTailscaleStatus returns the current Tailscale installation, daemon, and mesh status.
func (s *Service) GetTailscaleStatus(ctx context.Context) TailscaleStatus {
	if s.cfg.DryRun {
		tailscaleDryMu.Lock()
		defer tailscaleDryMu.Unlock()
		st := getDryRunTailscaleStateLocked(s)
		return st.status
	}

	userspace := !hasTunDevice()
	binPath, err := resolveTailscaleBinary()
	if err != nil {
		return TailscaleStatus{
			Installed:     false,
			BackendState:  "NotInstalled",
			UserspaceMode: userspace,
		}
	}

	cmdCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	out, err := exec.CommandContext(cmdCtx, binPath, "status", "--json").CombinedOutput()
	if err != nil {
		errMsg := strings.TrimSpace(string(out))
		if errMsg == "" {
			errMsg = err.Error()
		}
		return TailscaleStatus{
			Installed:     true,
			DaemonRunning: false,
			Connected:     false,
			BackendState:  "Stopped",
			UserspaceMode: userspace,
			Error:         errMsg,
		}
	}

	st, err := parseTailscaleStatusJSON(out, userspace)
	if err != nil {
		return TailscaleStatus{
			Installed:     true,
			DaemonRunning: true,
			BackendState:  "Unknown",
			UserspaceMode: userspace,
			Error:         err.Error(),
		}
	}

	if st.Connected && st.DNSName != "" {
		funnelOut, fErr := exec.CommandContext(cmdCtx, binPath, "funnel", "status", "--json").CombinedOutput()
		if fErr == nil && len(funnelOut) > 0 {
			var funnelMap map[string]any
			if json.Unmarshal(funnelOut, &funnelMap) == nil {
				if allow, ok := funnelMap["AllowFunnel"].(map[string]any); ok && len(allow) > 0 {
					st.FunnelEnabled = true
					st.FunnelURL = "https://" + st.DNSName
				}
			}
		}
	}

	return st
}

func getDryRunTailscaleStateLocked(s *Service) *tailscaleDryRunState {
	st, ok := tailscaleDryStates[s]
	if !ok {
		st = &tailscaleDryRunState{
			status: TailscaleStatus{
				Installed:     true,
				DaemonRunning: false,
				Connected:     false,
				BackendState:  "Stopped",
				UserspaceMode: !hasTunDevice(),
			},
		}
		tailscaleDryStates[s] = st
	}
	return st
}

// InstallTailscale installs Tailscale using Termux pkg or the official Tailscale install script.
func (s *Service) InstallTailscale(ctx context.Context) error {
	if s.cfg.DryRun {
		tailscaleDryMu.Lock()
		defer tailscaleDryMu.Unlock()
		st := getDryRunTailscaleStateLocked(s)
		st.status.Installed = true
		return nil
	}

	if _, err := resolveTailscaleBinary(); err == nil {
		return nil
	}

	var cmd *exec.Cmd
	if isTermuxEnv() {
		cmd = exec.CommandContext(ctx, "pkg", "install", "-y", "tailscale")
	} else {
		cmd = exec.CommandContext(ctx, "sh", "-c", "curl -fsSL https://tailscale.com/install.sh | sh")
	}

	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("install tailscale failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// UpTailscale ensures tailscaled is running (using userspace networking if /dev/net/tun is absent)
// and brings the Tailscale interface up with optional auth key, hostname, and Tailscale SSH.
func (s *Service) UpTailscale(ctx context.Context, authKey, hostname string, enableSSH bool) (TailscaleStatus, error) {
	authKey = strings.TrimSpace(authKey)
	hostname = strings.TrimSpace(hostname)

	if s.cfg.DryRun {
		tailscaleDryMu.Lock()
		defer tailscaleDryMu.Unlock()
		st := getDryRunTailscaleStateLocked(s)
		host := hostname
		if host == "" {
			if st.status.Hostname != "" {
				host = st.status.Hostname
			} else {
				host = "clouddeck"
			}
		}
		st.status.Installed = true
		st.status.DaemonRunning = true
		st.status.Connected = true
		st.status.BackendState = "Running"
		st.status.IPv4 = "100.64.0.10"
		st.status.IPv6 = "fd7a:115c:a1e0::10"
		st.status.Hostname = host
		st.status.DNSName = host + ".tailnet.ts.net"
		st.status.AuthURL = ""
		st.status.Peers = 2
		st.status.Error = ""
		return st.status, nil
	}

	binPath, err := resolveTailscaleBinary()
	if err != nil {
		return TailscaleStatus{}, apierr.BadRequest("tailscale_not_installed", "tailscale binary is not installed; install it first")
	}

	if err := s.ensureTailscaledRunning(ctx, binPath); err != nil {
		return s.GetTailscaleStatus(ctx), err
	}

	args := []string{"up", "--timeout=10s"}
	if authKey != "" {
		args = append(args, "--auth-key="+authKey)
	}
	if hostname != "" {
		args = append(args, "--hostname="+hostname)
	}
	if enableSSH {
		args = append(args, "--ssh")
	}

	cmdCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	out, err := exec.CommandContext(cmdCtx, binPath, args...).CombinedOutput()
	st := s.GetTailscaleStatus(ctx)
	if err != nil {
		// If interactive login is required, tailscale up may time out while AuthURL is populated.
		if st.BackendState == "NeedsLogin" && st.AuthURL != "" {
			return st, nil
		}
		if errors.Is(cmdCtx.Err(), context.DeadlineExceeded) && st.AuthURL != "" {
			return st, nil
		}
		return st, fmt.Errorf("tailscale up failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}

	return st, nil
}

func (s *Service) ensureTailscaledRunning(ctx context.Context, tailscaleBin string) error {
	checkCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	if exec.CommandContext(checkCtx, tailscaleBin, "status", "--json").Run() == nil {
		return nil
	}

	daemonBin, err := resolveTailscaledBinary()
	if err != nil {
		return fmt.Errorf("tailscaled is not running and binary was not found: %w", err)
	}

	args := []string{}
	if !hasTunDevice() {
		args = append(args, "--tun=userspace-networking")
	}
	if s.cfg.StateDir != "" {
		stateDir := filepath.Join(s.cfg.StateDir, "tailscale")
		if os.MkdirAll(stateDir, 0o700) == nil {
			args = append(args, "--state="+filepath.Join(stateDir, "tailscaled.state"))
		}
	}

	cmd := exec.Command(daemonBin, args...)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("start tailscaled: %w", err)
	}
	go func() {
		_ = cmd.Wait()
	}()

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
		pingCtx, pingCancel := context.WithTimeout(ctx, 1*time.Second)
		err := exec.CommandContext(pingCtx, tailscaleBin, "status", "--json").Run()
		pingCancel()
		if err == nil {
			return nil
		}
	}

	return fmt.Errorf("tailscaled started but did not become ready in time")
}

// DownTailscale disconnects the node from the Tailscale tailnet.
func (s *Service) DownTailscale(ctx context.Context) error {
	if s.cfg.DryRun {
		tailscaleDryMu.Lock()
		defer tailscaleDryMu.Unlock()
		st := getDryRunTailscaleStateLocked(s)
		st.status.Connected = false
		st.status.BackendState = "Stopped"
		st.status.FunnelEnabled = false
		st.status.FunnelURL = ""
		st.status.Error = ""
		return nil
	}

	binPath, err := resolveTailscaleBinary()
	if err != nil {
		return apierr.BadRequest("tailscale_not_installed", "tailscale binary is not installed")
	}

	out, err := exec.CommandContext(ctx, binPath, "down").CombinedOutput()
	if err != nil {
		return fmt.Errorf("tailscale down failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

// SetTailscaleFunnel enables or disables Tailscale Funnel for the given local port (default 2083).
func (s *Service) SetTailscaleFunnel(ctx context.Context, port int, enable bool) (TailscaleStatus, error) {
	if port <= 0 {
		port = 2083
	}

	if s.cfg.DryRun {
		tailscaleDryMu.Lock()
		defer tailscaleDryMu.Unlock()
		st := getDryRunTailscaleStateLocked(s)
		if !st.status.Connected {
			return st.status, apierr.BadRequest("tailscale_not_connected", "tailscale must be connected before configuring funnel")
		}
		st.status.FunnelEnabled = enable
		if enable {
			dns := st.status.DNSName
			if dns == "" {
				dns = "clouddeck.tailnet.ts.net"
			}
			st.status.FunnelURL = "https://" + dns
		} else {
			st.status.FunnelURL = ""
		}
		return st.status, nil
	}

	binPath, err := resolveTailscaleBinary()
	if err != nil {
		return TailscaleStatus{}, apierr.BadRequest("tailscale_not_installed", "tailscale binary is not installed")
	}

	portStr := strconv.Itoa(port)
	var args []string
	if enable {
		args = []string{"funnel", "--bg", portStr}
	} else {
		args = []string{"funnel", portStr, "off"}
	}

	out, err := exec.CommandContext(ctx, binPath, args...).CombinedOutput()
	if err != nil {
		return s.GetTailscaleStatus(ctx), fmt.Errorf("tailscale funnel failed: %w (%s)", err, strings.TrimSpace(string(out)))
	}

	st := s.GetTailscaleStatus(ctx)
	st.FunnelEnabled = enable
	if enable && st.DNSName != "" {
		st.FunnelURL = "https://" + st.DNSName
	} else if !enable {
		st.FunnelURL = ""
	}
	return st, nil
}
