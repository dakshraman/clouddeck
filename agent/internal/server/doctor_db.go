package server

import (
	"bytes"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
)

// handleCheckSiteDB parses the site's .env or wp-config.php and tests DB connectivity.
func (s *Server) handleCheckSiteDB(w http.ResponseWriter, r *http.Request) {
	if s.doctor == nil {
		writeError(w, apierr.Internal("doctor service is not initialized"))
		return
	}
	domain := strings.TrimSpace(r.PathValue("domain"))
	if domain == "" {
		writeError(w, apierr.BadRequest("missing_domain", "domain is required"))
		return
	}

	site, err := s.sites.Get(domain)
	if err != nil {
		writeError(w, apierr.NotFound("site_not_found", fmt.Sprintf("site %q not found", domain)))
		return
	}

	result := s.doctor.CheckSiteDB(r.Context(), domain, site.Root)
	writeJSON(w, http.StatusOK, result)
}

// handleRepairSiteDB ensures the site's database, user, and grants exist via root mysql/psql.
func (s *Server) handleRepairSiteDB(w http.ResponseWriter, r *http.Request) {
	if s.doctor == nil {
		writeError(w, apierr.Internal("doctor service is not initialized"))
		return
	}
	domain := strings.TrimSpace(r.PathValue("domain"))
	if domain == "" {
		writeError(w, apierr.BadRequest("missing_domain", "domain is required"))
		return
	}

	site, err := s.sites.Get(domain)
	if err != nil {
		writeError(w, apierr.NotFound("site_not_found", fmt.Sprintf("site %q not found", domain)))
		return
	}

	result, repairErr := s.doctor.RepairSiteDB(r.Context(), domain, site.Root)
	if repairErr != nil && !result.Detected {
		writeError(w, apierr.BadRequest("db_credentials_missing", repairErr.Error()))
		return
	}
	if repairErr != nil {
		writeJSON(w, http.StatusOK, result)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

// handleStreamSiteLogs streams live log lines over Server-Sent Events (SSE).
func (s *Server) handleStreamSiteLogs(w http.ResponseWriter, r *http.Request) {
	domain := strings.TrimSpace(r.PathValue("domain"))
	if domain == "" {
		writeError(w, apierr.BadRequest("missing_domain", "domain is required"))
		return
	}

	site, err := s.sites.Get(domain)
	if err != nil {
		writeError(w, apierr.NotFound("site_not_found", fmt.Sprintf("site %q not found", domain)))
		return
	}

	source := strings.TrimSpace(r.URL.Query().Get("source"))
	if source == "" {
		source = "nginx-error"
	}

	logPath, err := s.resolveStreamLogPath(domain, site.PHPVersion, source)
	if err != nil {
		writeError(w, err)
		return
	}

	flusher, ok := w.(http.Flusher)
	if !ok {
		writeError(w, apierr.Internal("streaming is not supported"))
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	var offset int64
	var partial string

	// Emit initial tail lines if the log file already exists.
	if lines, size, err := readInitialLogTail(logPath, 50); err == nil {
		offset = size
		for _, line := range lines {
			fmt.Fprintf(w, "data: %s\n\n", line)
		}
	} else {
		fmt.Fprintf(w, ": waiting for %s\n\n", filepath.Base(logPath))
	}
	flusher.Flush()

	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			newLines, newOffset, newPartial, changed := readLogDelta(logPath, offset, partial)
			offset = newOffset
			partial = newPartial
			if changed && len(newLines) > 0 {
				for _, line := range newLines {
					fmt.Fprintf(w, "data: %s\n\n", line)
				}
				flusher.Flush()
			}
		}
	}
}

func (s *Server) resolveStreamLogPath(domain, phpVersion, source string) (string, error) {
	switch source {
	case "nginx-error":
		return filepath.Join(s.cfg.LogDir, domain+".error.log"), nil
	case "nginx-access":
		return filepath.Join(s.cfg.LogDir, domain+".access.log"), nil
	case "php-fpm":
		var candidates []string
		if phpVersion != "" && phpVersion != "static" {
			candidates = append(candidates,
				filepath.Join(s.cfg.LogDir, fmt.Sprintf("php%s-fpm.log", phpVersion)),
				fmt.Sprintf("/var/log/php%s-fpm.log", phpVersion),
			)
		}
		candidates = append(candidates,
			filepath.Join(s.cfg.LogDir, "php-fpm.log"),
			"/var/log/php-fpm.log",
		)
		for _, c := range candidates {
			if _, err := os.Stat(c); err == nil {
				return c, nil
			}
		}
		return candidates[0], nil
	case "app":
		// Check StateDir/logs/apps/<domain>/<app>/app.log
		appSiteDir := filepath.Join(s.cfg.StateDir, "logs", "apps", domain)
		if entries, err := os.ReadDir(appSiteDir); err == nil {
			for _, e := range entries {
				if e.IsDir() {
					p := filepath.Join(appSiteDir, e.Name(), "app.log")
					if _, statErr := os.Stat(p); statErr == nil {
						return p, nil
					}
				}
			}
		}
		if s.cfg.AppLogDir != "" {
			p := filepath.Join(s.cfg.AppLogDir, domain+".log")
			if _, err := os.Stat(p); err == nil {
				return p, nil
			}
		}
		return filepath.Join(appSiteDir, "app.log"), nil
	default:
		return "", apierr.BadRequest("invalid_source", "source must be one of nginx-error, nginx-access, php-fpm, app")
	}
}

func readInitialLogTail(path string, maxLines int) ([]string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil {
		return nil, 0, err
	}
	size := info.Size()
	const maxBytes = 64 * 1024
	start := int64(0)
	if size > maxBytes {
		start = size - maxBytes
	}
	if _, err := f.Seek(start, io.SeekStart); err != nil {
		return nil, size, err
	}
	data, err := io.ReadAll(f)
	if err != nil {
		return nil, size, err
	}
	rawLines := strings.Split(strings.ReplaceAll(string(data), "\r\n", "\n"), "\n")
	var out []string
	for _, l := range rawLines {
		if l != "" {
			out = append(out, l)
		}
	}
	if len(out) > maxLines {
		out = out[len(out)-maxLines:]
	}
	return out, size, nil
}

func readLogDelta(path string, offset int64, partial string) ([]string, int64, string, bool) {
	f, err := os.Open(path)
	if err != nil {
		return nil, offset, partial, false
	}
	defer f.Close()

	info, err := f.Stat()
	if err != nil {
		return nil, offset, partial, false
	}
	size := info.Size()
	if size < offset {
		// File was truncated or rotated.
		offset = 0
		partial = ""
	}
	if size == offset {
		return nil, offset, partial, false
	}

	if _, err := f.Seek(offset, io.SeekStart); err != nil {
		return nil, offset, partial, false
	}
	var buf bytes.Buffer
	n, err := io.Copy(&buf, io.LimitReader(f, 256*1024))
	if err != nil || n == 0 {
		return nil, offset, partial, false
	}

	chunk := partial + strings.ReplaceAll(buf.String(), "\r\n", "\n")
	parts := strings.Split(chunk, "\n")
	newPartial := parts[len(parts)-1]
	var lines []string
	for _, l := range parts[:len(parts)-1] {
		if l != "" {
			lines = append(lines, l)
		}
	}
	return lines, offset + n, newPartial, len(lines) > 0
}
