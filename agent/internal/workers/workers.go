// Package workers manages per-site systemd background worker and queue daemon units.
package workers

import (
	"context"
	"fmt"
	"math"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/safeexec"
	"clouddeck/agent/internal/sites"
)

const (
	StatusActive   = "active"
	StatusInactive = "inactive"
	StatusFailed   = "failed"

	defaultLogLines = 100
	maxLogLines     = 1000
	maxNumProcs     = 32
)

var (
	nameRe     = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,47}$`)
	sanitizeRe = regexp.MustCompile(`[^a-z0-9-]+`)
)

// Worker describes a per-site systemd background worker unit and its live state.
type Worker struct {
	Name        string `json:"name"`
	UnitName    string `json:"unitName"`
	Command     string `json:"command"`
	NumProcs    int    `json:"numProcs"`
	Directory   string `json:"directory"`
	User        string `json:"user"`
	AutoRestart bool   `json:"autoRestart"`
	Status      string `json:"status"`
	PID         int    `json:"pid"`
	MemoryBytes uint64 `json:"memoryBytes"`
}

// CreateRequest is the payload for creating a new worker unit.
type CreateRequest struct {
	Name        string `json:"name"`
	Command     string `json:"command"`
	NumProcs    int    `json:"numProcs"`
	Directory   string `json:"directory"`
	User        string `json:"user"`
	AutoRestart bool   `json:"autoRestart"`
}

// Manager manages per-site systemd worker units.
type Manager struct {
	cfg   config.Config
	audit *audit.Log
}

// New creates a new workers Manager.
func New(cfg config.Config, auditLog *audit.Log) *Manager {
	return &Manager{cfg: cfg, audit: auditLog}
}

func (m *Manager) unitDir() string {
	if strings.TrimSpace(m.cfg.AppUnitDir) != "" {
		return m.cfg.AppUnitDir
	}
	return "/etc/systemd/system"
}

func (m *Manager) logFilePath(domain, name string) string {
	base := m.cfg.StateDir
	if strings.TrimSpace(base) == "" {
		base = "./data"
	}
	return filepath.Join(base, "logs", "workers", SanitizeDomain(domain), name+".log")
}

// SanitizeDomain converts a domain name into a systemd-safe unit name segment.
func SanitizeDomain(domain string) string {
	s := strings.ToLower(strings.TrimSpace(domain))
	s = sanitizeRe.ReplaceAllString(s, "-")
	return strings.Trim(s, "-")
}

// UnitName returns the systemd unit name (with .service suffix) for a site worker.
func UnitName(domain, name string) string {
	return fmt.Sprintf("clouddeck-worker-%s-%s.service", SanitizeDomain(domain), name)
}

func validateName(raw string) (string, error) {
	name := strings.ToLower(strings.TrimSpace(raw))
	if !nameRe.MatchString(name) {
		return "", apierr.BadRequest("invalid_worker_name", "worker name must be 1-48 lowercase alphanumeric characters, dashes, or underscores")
	}
	return name, nil
}

func (m *Manager) unitPath(domain, name string) string {
	return filepath.Join(m.unitDir(), UnitName(domain, name))
}

func noopLogger(level, msg string) {}

// List returns all configured workers for a domain along with their live systemd state.
func (m *Manager) List(ctx context.Context, rawDomain string) ([]Worker, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return nil, err
	}

	prefix := fmt.Sprintf("clouddeck-worker-%s-", SanitizeDomain(domain))
	entries, err := os.ReadDir(m.unitDir())
	if err != nil {
		if os.IsNotExist(err) {
			return []Worker{}, nil
		}
		return nil, apierr.Internal(fmt.Sprintf("read worker unit dir: %v", err))
	}

	out := make([]Worker, 0)
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		fname := entry.Name()
		if !strings.HasPrefix(fname, prefix) || !strings.HasSuffix(fname, ".service") {
			continue
		}
		name := strings.TrimSuffix(strings.TrimPrefix(fname, prefix), ".service")
		if name == "" {
			continue
		}
		w, err := m.readWorker(ctx, domain, name, filepath.Join(m.unitDir(), fname))
		if err != nil {
			continue
		}
		out = append(out, w)
	}

	sort.Slice(out, func(i, j int) bool {
		return out[i].Name < out[j].Name
	})
	return out, nil
}

// Create writes a new systemd worker unit, enables it, and starts it.
func (m *Manager) Create(ctx context.Context, rawDomain string, req CreateRequest) (Worker, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return Worker{}, err
	}
	name, err := validateName(req.Name)
	if err != nil {
		return Worker{}, err
	}
	command := strings.TrimSpace(req.Command)
	if command == "" || strings.ContainsAny(command, "\r\n") {
		return Worker{}, apierr.BadRequest("invalid_command", "command is required and must not contain newlines")
	}

	numProcs := req.NumProcs
	if numProcs <= 0 {
		numProcs = 1
	}
	if numProcs > maxNumProcs {
		return Worker{}, apierr.BadRequest("invalid_num_procs", fmt.Sprintf("numProcs must be between 1 and %d", maxNumProcs))
	}

	dir := strings.TrimSpace(req.Directory)
	if dir == "" {
		webroot := m.cfg.Webroot
		if strings.TrimSpace(webroot) == "" {
			webroot = "/www/wwwroot"
		}
		dir = filepath.Join(webroot, domain)
	}

	user := strings.TrimSpace(req.User)
	if user == "" {
		user = strings.TrimSpace(m.cfg.WebRunAs)
	}
	if strings.ContainsAny(user, "\r\n ") {
		return Worker{}, apierr.BadRequest("invalid_user", "invalid user name")
	}

	unitPath := m.unitPath(domain, name)
	if _, err := os.Stat(unitPath); err == nil {
		return Worker{}, apierr.Conflict("worker_exists", fmt.Sprintf("worker %q already exists for %s", name, domain))
	}

	if err := os.MkdirAll(m.unitDir(), 0o755); err != nil {
		return Worker{}, apierr.Internal(fmt.Sprintf("create unit dir: %v", err))
	}
	logFile := m.logFilePath(domain, name)
	if err := os.MkdirAll(filepath.Dir(logFile), 0o755); err != nil {
		return Worker{}, apierr.Internal(fmt.Sprintf("create worker log dir: %v", err))
	}

	content := renderUnit(domain, name, command, numProcs, dir, user, req.AutoRestart, logFile)
	if err := os.WriteFile(unitPath, []byte(content), 0o644); err != nil {
		return Worker{}, apierr.Internal(fmt.Sprintf("write unit file: %v", err))
	}

	unit := UnitName(domain, name)
	if err := safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "daemon-reload"); err != nil {
		_ = os.Remove(unitPath)
		return Worker{}, apierr.Internal(fmt.Sprintf("systemd daemon-reload: %v", err))
	}
	if err := safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "enable", unit); err != nil {
		_ = os.Remove(unitPath)
		return Worker{}, apierr.Internal(fmt.Sprintf("systemd enable: %v", err))
	}
	if err := safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "start", unit); err != nil {
		return Worker{}, apierr.Internal(fmt.Sprintf("systemd start: %v", err))
	}

	m.recordAudit("worker.create", domain+"/"+name, fmt.Sprintf("command=%s procs=%d", command, numProcs))

	w, err := m.readWorker(ctx, domain, name, unitPath)
	if err != nil {
		return Worker{}, err
	}
	if m.cfg.DryRun {
		w.Status = StatusActive
	}
	return w, nil
}

// Action performs start, stop, or restart on an existing worker unit.
func (m *Manager) Action(ctx context.Context, rawDomain, rawName, rawAction string) (Worker, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return Worker{}, err
	}
	name, err := validateName(rawName)
	if err != nil {
		return Worker{}, err
	}

	action := strings.ToLower(strings.TrimSpace(rawAction))
	switch action {
	case "start", "stop", "restart":
	default:
		return Worker{}, apierr.BadRequest("invalid_action", fmt.Sprintf("unsupported worker action %q (allowed: start, stop, restart)", rawAction))
	}

	unitPath := m.unitPath(domain, name)
	if _, err := os.Stat(unitPath); os.IsNotExist(err) {
		return Worker{}, apierr.NotFound("worker_not_found", fmt.Sprintf("worker %q not found for %s", name, domain))
	}

	unit := UnitName(domain, name)
	if err := safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", action, unit); err != nil {
		return Worker{}, apierr.Internal(fmt.Sprintf("systemctl %s %s: %v", action, unit, err))
	}

	m.recordAudit("worker."+action, domain+"/"+name, "")

	w, err := m.readWorker(ctx, domain, name, unitPath)
	if err != nil {
		return Worker{}, err
	}
	if m.cfg.DryRun {
		if action == "stop" {
			w.Status = StatusInactive
		} else {
			w.Status = StatusActive
		}
	}
	return w, nil
}

// Delete stops, disables, and removes a worker unit file.
func (m *Manager) Delete(ctx context.Context, rawDomain, rawName string) error {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return err
	}
	name, err := validateName(rawName)
	if err != nil {
		return err
	}

	unitPath := m.unitPath(domain, name)
	if _, err := os.Stat(unitPath); os.IsNotExist(err) {
		return apierr.NotFound("worker_not_found", fmt.Sprintf("worker %q not found for %s", name, domain))
	}

	unit := UnitName(domain, name)
	_ = safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "stop", unit)
	_ = safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "disable", unit)

	if err := os.Remove(unitPath); err != nil && !os.IsNotExist(err) {
		return apierr.Internal(fmt.Sprintf("remove unit file: %v", err))
	}
	_ = safeexec.Run(ctx, m.cfg.DryRun, noopLogger, "systemctl", "daemon-reload")

	m.recordAudit("worker.delete", domain+"/"+name, "")
	return nil
}

// Logs returns the recent log lines for a worker unit.
func (m *Manager) Logs(ctx context.Context, rawDomain, rawName string, lines int) ([]string, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return nil, err
	}
	name, err := validateName(rawName)
	if err != nil {
		return nil, err
	}
	if _, err := os.Stat(m.unitPath(domain, name)); os.IsNotExist(err) {
		return nil, apierr.NotFound("worker_not_found", fmt.Sprintf("worker %q not found for %s", name, domain))
	}

	if lines <= 0 {
		lines = defaultLogLines
	}
	if lines > maxLogLines {
		lines = maxLogLines
	}

	logFile := m.logFilePath(domain, name)
	if m.cfg.DryRun {
		if tail, err := tailFile(logFile, lines); err == nil && len(tail) > 0 {
			return tail, nil
		}
		return []string{fmt.Sprintf("[dry-run] no logs captured yet for %s", UnitName(domain, name))}, nil
	}

	unit := UnitName(domain, name)
	out, err := exec.CommandContext(ctx, "journalctl", "-u", unit, "-n", strconv.Itoa(lines), "--no-pager", "--output=short-iso").Output()
	if err == nil {
		raw := strings.TrimRight(string(out), "\r\n")
		if raw != "" {
			return strings.Split(raw, "\n"), nil
		}
	}

	if tail, err := tailFile(logFile, lines); err == nil {
		return tail, nil
	}
	return []string{}, nil
}

func (m *Manager) readWorker(ctx context.Context, domain, name, unitPath string) (Worker, error) {
	raw, err := os.ReadFile(unitPath)
	if err != nil {
		return Worker{}, apierr.Internal(fmt.Sprintf("read unit file: %v", err))
	}

	w := Worker{
		Name:     name,
		UnitName: UnitName(domain, name),
		NumProcs: 1,
		Status:   StatusInactive,
	}

	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		switch {
		case strings.HasPrefix(line, "# command: "):
			w.Command = strings.TrimPrefix(line, "# command: ")
		case strings.HasPrefix(line, "# numprocs: "):
			if n, err := strconv.Atoi(strings.TrimPrefix(line, "# numprocs: ")); err == nil && n > 0 {
				w.NumProcs = n
			}
		case strings.HasPrefix(line, "WorkingDirectory="):
			w.Directory = strings.TrimPrefix(line, "WorkingDirectory=")
		case strings.HasPrefix(line, "User="):
			w.User = strings.TrimPrefix(line, "User=")
		case strings.HasPrefix(line, "Restart="):
			val := strings.TrimPrefix(line, "Restart=")
			w.AutoRestart = val == "always" || val == "on-failure"
		case strings.HasPrefix(line, "ExecStart=") && w.Command == "":
			cmdVal := strings.TrimPrefix(line, "ExecStart=/bin/sh -lc ")
			if unquoted, err := strconv.Unquote(cmdVal); err == nil {
				w.Command = unquoted
			} else {
				w.Command = cmdVal
			}
		}
	}

	if !m.cfg.DryRun {
		status, pid, mem := querySystemdStatus(ctx, w.UnitName)
		w.Status = status
		w.PID = pid
		w.MemoryBytes = mem
	}
	return w, nil
}

func querySystemdStatus(ctx context.Context, unit string) (status string, pid int, mem uint64) {
	status = StatusInactive
	out, err := exec.CommandContext(ctx, "systemctl", "show", unit,
		"--property=ActiveState,SubState,MainPID,MemoryCurrent").Output()
	if err != nil {
		return status, 0, 0
	}
	props := make(map[string]string)
	for _, line := range strings.Split(string(out), "\n") {
		if k, v, ok := strings.Cut(line, "="); ok {
			props[strings.TrimSpace(k)] = strings.TrimSpace(v)
		}
	}

	switch props["ActiveState"] {
	case "active":
		status = StatusActive
	case "failed":
		status = StatusFailed
	case "activating":
		if props["SubState"] == "auto-restart" {
			status = StatusFailed
		} else {
			status = StatusActive
		}
	default:
		status = StatusInactive
	}

	if p, err := strconv.Atoi(props["MainPID"]); err == nil && p > 0 {
		pid = p
	}
	if mStr := props["MemoryCurrent"]; mStr != "" && mStr != "[not set]" {
		if mVal, err := strconv.ParseUint(mStr, 10, 64); err == nil && mVal < math.MaxUint64 {
			mem = mVal
		}
	}
	return status, pid, mem
}

func renderUnit(domain, name, command string, numProcs int, dir, user string, autoRestart bool, logFile string) string {
	restart := "no"
	if autoRestart {
		restart = "always"
	}

	execCmd := command
	if numProcs > 1 {
		// Spawn numProcs child processes in the same cgroup and forward TERM/INT.
		execCmd = fmt.Sprintf("trap 'kill 0' TERM INT; i=1; while [ $i -le %d ]; do (%s) & i=$((i+1)); done; wait", numProcs, command)
	}

	userLine := ""
	if user != "" {
		userLine = "User=" + user + "\n"
	}

	return fmt.Sprintf(`# managed-by: clouddeck-worker
# domain: %s
# name: %s
# command: %s
# numprocs: %d
[Unit]
Description=CloudDeck worker %s for %s
After=network.target
StartLimitIntervalSec=60
StartLimitBurst=5

[Service]
Type=simple
WorkingDirectory=%s
ExecStart=/bin/sh -lc %s
Restart=%s
RestartSec=3
KillSignal=SIGTERM
TimeoutStopSec=20
NoNewPrivileges=true
%sStandardOutput=append:%s
StandardError=append:%s

[Install]
WantedBy=multi-user.target
`,
		domain, name, command, numProcs,
		name, domain,
		dir,
		strconv.Quote(execCmd),
		restart,
		userLine,
		logFile,
		logFile,
	)
}

func tailFile(path string, lines int) ([]string, error) {
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	trimmed := strings.TrimRight(string(raw), "\r\n")
	if trimmed == "" {
		return []string{}, nil
	}
	all := strings.Split(trimmed, "\n")
	if len(all) <= lines {
		return all, nil
	}
	return all[len(all)-lines:], nil
}

func (m *Manager) recordAudit(action, target, details string) {
	if m.audit == nil {
		return
	}
	_ = m.audit.Append(audit.Record{
		TS:     time.Now().UTC(),
		Action: action,
		Params: map[string]any{"target": target, "details": details},
		Result: audit.ResultAccepted,
	})
}
