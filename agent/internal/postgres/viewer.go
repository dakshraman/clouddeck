package postgres

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/php"
	"clouddeck/agent/internal/safeexec"
)

const (
	adminerPort       = 8889
	adminerDownload   = "https://github.com/vrana/adminer/releases/latest/download/adminer.php"
	adminerNginxConf  = "clouddeck-pgviewer.conf"
	adminerProbeDelay = 2 * time.Second
)

// ViewerStatus describes the PostgreSQL web viewer (Adminer) state.
type ViewerStatus struct {
	Installed bool   `json:"installed"`
	Reachable bool   `json:"reachable"`
	Port      int    `json:"port"`
	Tool      string `json:"tool"`
}

func (s *Service) viewerDir() string {
	return filepath.Join(s.cfg.StateDir, "adminer")
}

// ViewerStatus checks whether Adminer is installed and reachable on port 8889.
func (s *Service) ViewerStatus() ViewerStatus {
	indexFile := filepath.Join(s.viewerDir(), "index.php")
	st, err := os.Stat(indexFile)
	if err != nil || st.IsDir() || st.Size() == 0 {
		return ViewerStatus{Installed: false, Reachable: false, Port: adminerPort, Tool: "adminer"}
	}

	client := &http.Client{Timeout: adminerProbeDelay}
	resp, err := client.Get(fmt.Sprintf("http://127.0.0.1:%d/", adminerPort))
	reachable := err == nil && resp != nil && resp.StatusCode < 500
	if resp != nil {
		_ = resp.Body.Close()
	}

	return ViewerStatus{
		Installed: true,
		Reachable: reachable,
		Port:      adminerPort,
		Tool:      "adminer",
	}
}

// InstallViewer downloads Adminer, configures Nginx on port 8889 with PHP-FPM, and reloads Nginx.
func (s *Service) InstallViewer(ctx context.Context) (ViewerStatus, error) {
	if s.cfg.DryRun {
		return ViewerStatus{}, apierr.Conflict("dry_run", "viewer installation is disabled in dry-run mode")
	}

	dir := s.viewerDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return ViewerStatus{}, apierr.Internal(fmt.Sprintf("create adminer dir: %v", err))
	}

	indexFile := filepath.Join(dir, "index.php")
	if st, err := os.Stat(indexFile); err != nil || st.Size() == 0 {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, adminerDownload, nil)
		if err != nil {
			return ViewerStatus{}, apierr.Internal(fmt.Sprintf("build download request: %v", err))
		}
		client := &http.Client{Timeout: 45 * time.Second}
		resp, err := client.Do(req)
		if err != nil {
			return ViewerStatus{}, apierr.Internal(fmt.Sprintf("download adminer: %v", err))
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return ViewerStatus{}, apierr.Internal(fmt.Sprintf("download adminer: HTTP %d", resp.StatusCode))
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
		if err != nil || len(data) < 1024 {
			return ViewerStatus{}, apierr.Internal("downloaded adminer payload is invalid")
		}
		if err := os.WriteFile(indexFile, data, 0o644); err != nil {
			return ViewerStatus{}, apierr.Internal(fmt.Sprintf("write adminer: %v", err))
		}
	}

	// Pick an installed PHP-FPM socket
	versions := php.Available(s.cfg.PHPBase)
	if len(versions) == 0 {
		return ViewerStatus{}, apierr.New(http.StatusPreconditionFailed, "php_required", "no PHP-FPM version is installed; install PHP from Runtimes first")
	}
	phpVer := versions[len(versions)-1]
	sock := fmt.Sprintf("/run/php/php%s-fpm.sock", phpVer)

	confPath := filepath.Join(s.cfg.NginxSitesDir, adminerNginxConf)
	conf := fmt.Sprintf(`server {
    listen %d;
    listen [::]:%d;
    server_name _;

    root %s;
    index index.php;

    location / {
        try_files $uri $uri/ /index.php?$args;
    }

    location ~ \.php$ {
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
        fastcgi_pass unix:%s;
    }
}
`, adminerPort, adminerPort, dir, sock)

	if err := os.WriteFile(confPath, []byte(conf), 0o644); err != nil {
		return ViewerStatus{}, apierr.Internal(fmt.Sprintf("write nginx config: %v", err))
	}

	if err := safeexec.Run(ctx, s.cfg.DryRun, nil, "nginx", "-t"); err != nil {
		_ = os.Remove(confPath)
		return ViewerStatus{}, apierr.Internal(fmt.Sprintf("nginx -t failed: %v", err))
	}
	if err := safeexec.Run(ctx, s.cfg.DryRun, nil, "systemctl", "reload", "nginx"); err != nil {
		if err2 := safeexec.Run(ctx, s.cfg.DryRun, nil, "nginx", "-s", "reload"); err2 != nil {
			return ViewerStatus{}, apierr.Internal(fmt.Sprintf("reload nginx: %v (fallback: %v)", err, err2))
		}
	}

	// Ensure php-pgsql is installed if apt-get is available (best effort)
	if out, err := exec.CommandContext(ctx, "php"+phpVer, "-m").Output(); err == nil {
		if !strings.Contains(string(out), "pgsql") {
			_ = safeexec.Run(ctx, s.cfg.DryRun, nil, "apt-get", "install", "-y", "php"+phpVer+"-pgsql")
			_ = safeexec.Run(ctx, s.cfg.DryRun, nil, "systemctl", "reload", "php"+phpVer+"-fpm")
		}
	}

	return s.ViewerStatus(), nil
}
