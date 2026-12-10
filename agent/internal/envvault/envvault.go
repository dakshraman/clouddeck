// Package envvault manages versioned .env files and secrets per site.
package envvault

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/sites"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/workers"
)

const maxRevisions = 20

var (
	envKeyRe  = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)
	revSeq    atomic.Uint64
	revFileRe = regexp.MustCompile(`^[A-Za-z0-9._-]+$`)
)

// SiteLookup resolves a domain to its stored site metadata.
type SiteLookup interface {
	Get(rawDomain string) (store.Site, error)
}

// Entry represents a single key-value pair in a .env file.
type Entry struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// EnvData is the parsed and raw representation of a site's .env file.
type EnvData struct {
	Domain  string  `json:"domain"`
	Path    string  `json:"path"`
	Exists  bool    `json:"exists"`
	Raw     string  `json:"raw"`
	Entries []Entry `json:"entries"`
}

// SaveInput accepts either raw .env text or structured entries.
type SaveInput struct {
	Raw     *string `json:"raw,omitempty"`
	Entries []Entry `json:"entries,omitempty"`
}

// Revision describes a timestamped snapshot of a site's .env file.
type Revision struct {
	ID         string    `json:"id"`
	Timestamp  time.Time `json:"timestamp"`
	SizeBytes  int64     `json:"sizeBytes"`
	EntryCount int       `json:"entryCount"`
	Raw        string    `json:"raw,omitempty"`
}

// Service manages .env files and their revision history per site.
type Service struct {
	cfg   config.Config
	sites SiteLookup
	audit *audit.Log
}

// New creates a new envvault Service.
func New(cfg config.Config, siteLookup SiteLookup, auditLog *audit.Log) *Service {
	return &Service{
		cfg:   cfg,
		sites: siteLookup,
		audit: auditLog,
	}
}

func (s *Service) siteRoot(domain string) string {
	if s.sites != nil {
		if site, err := s.sites.Get(domain); err == nil && strings.TrimSpace(site.Root) != "" {
			return site.Root
		}
	}
	webroot := s.cfg.Webroot
	if strings.TrimSpace(webroot) == "" {
		webroot = "/www/wwwroot"
	}
	return filepath.Join(webroot, domain)
}

func (s *Service) envPath(domain string) string {
	return filepath.Join(s.siteRoot(domain), ".env")
}

func (s *Service) historyDir(domain string) string {
	base := s.cfg.StateDir
	if strings.TrimSpace(base) == "" {
		base = "./data"
	}
	return filepath.Join(base, "env-history", domain)
}

// GetEnv reads and parses the .env file for a domain.
func (s *Service) GetEnv(rawDomain string) (EnvData, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return EnvData{}, err
	}

	envPath := s.envPath(domain)
	data := EnvData{
		Domain:  domain,
		Path:    envPath,
		Exists:  false,
		Raw:     "",
		Entries: []Entry{},
	}

	rawBytes, err := os.ReadFile(envPath)
	if err != nil {
		if os.IsNotExist(err) {
			return data, nil
		}
		return EnvData{}, apierr.Internal(fmt.Sprintf("read .env: %v", err))
	}

	data.Exists = true
	data.Raw = string(rawBytes)
	data.Entries = ParseEnv(data.Raw)
	return data, nil
}

// SaveEnv updates the .env file for a domain, saves a timestamped snapshot
// (retaining the last 20 revisions), and optionally restarts active site workers.
func (s *Service) SaveEnv(ctx context.Context, rawDomain string, input SaveInput, reloadServices bool) (EnvData, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return EnvData{}, err
	}

	envPath := s.envPath(domain)
	existingBytes, _ := os.ReadFile(envPath)
	existingRaw := string(existingBytes)

	var nextRaw string
	if input.Raw != nil {
		nextRaw = normalizeNewlines(*input.Raw)
	} else {
		for _, e := range input.Entries {
			k := strings.TrimSpace(e.Key)
			if !envKeyRe.MatchString(k) {
				return EnvData{}, apierr.BadRequest("invalid_env_key", fmt.Sprintf("invalid environment variable key %q", e.Key))
			}
		}
		nextRaw = renderPreservingComments(existingRaw, input.Entries)
	}

	if nextRaw != "" && !strings.HasSuffix(nextRaw, "\n") {
		nextRaw += "\n"
	}

	if err := os.MkdirAll(filepath.Dir(envPath), 0o755); err != nil {
		return EnvData{}, apierr.Internal(fmt.Sprintf("create site dir: %v", err))
	}

	// Snapshot the previous .env if it existed and this is the first snapshot,
	// or always snapshot the new content so every update is recorded.
	if err := s.saveSnapshot(domain, nextRaw); err != nil {
		return EnvData{}, err
	}

	if err := os.WriteFile(envPath, []byte(nextRaw), 0o600); err != nil {
		return EnvData{}, apierr.Internal(fmt.Sprintf("write .env: %v", err))
	}

	if reloadServices {
		s.reloadSiteWorkers(ctx, domain)
	}

	s.recordAudit("env.save", domain, fmt.Sprintf("entries=%d reload=%v", len(ParseEnv(nextRaw)), reloadServices))
	return s.GetEnv(domain)
}

// ListHistory returns up to 20 saved .env revisions for a domain, newest first.
func (s *Service) ListHistory(rawDomain string) ([]Revision, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return nil, err
	}

	dir := s.historyDir(domain)
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return []Revision{}, nil
		}
		return nil, apierr.Internal(fmt.Sprintf("read env history: %v", err))
	}

	revs := make([]Revision, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".env") {
			continue
		}
		id := strings.TrimSuffix(entry.Name(), ".env")
		fullPath := filepath.Join(dir, entry.Name())
		info, err := entry.Info()
		if err != nil {
			continue
		}
		rawBytes, err := os.ReadFile(fullPath)
		if err != nil {
			continue
		}
		ts := parseRevisionTimestamp(id, info.ModTime())
		revs = append(revs, Revision{
			ID:         id,
			Timestamp:  ts,
			SizeBytes:  info.Size(),
			EntryCount: len(ParseEnv(string(rawBytes))),
			Raw:        string(rawBytes),
		})
	}

	sort.Slice(revs, func(i, j int) bool {
		if revs[i].ID != revs[j].ID {
			return revs[i].ID > revs[j].ID
		}
		return revs[i].Timestamp.After(revs[j].Timestamp)
	})

	return revs, nil
}

// Rollback restores a saved .env revision for a domain and records a new snapshot.
func (s *Service) Rollback(ctx context.Context, rawDomain, revisionID string) (EnvData, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return EnvData{}, err
	}

	id := strings.TrimSpace(revisionID)
	if id == "" || !revFileRe.MatchString(id) || strings.Contains(id, "..") {
		return EnvData{}, apierr.BadRequest("invalid_revision", "invalid revision id")
	}

	snapPath := filepath.Join(s.historyDir(domain), id+".env")
	rawBytes, err := os.ReadFile(snapPath)
	if err != nil {
		if os.IsNotExist(err) {
			return EnvData{}, apierr.NotFound("revision_not_found", fmt.Sprintf("revision %q not found", id))
		}
		return EnvData{}, apierr.Internal(fmt.Sprintf("read revision: %v", err))
	}

	raw := string(rawBytes)
	res, err := s.SaveEnv(ctx, domain, SaveInput{Raw: &raw}, false)
	if err != nil {
		return EnvData{}, err
	}
	s.recordAudit("env.rollback", domain, "revision="+id)
	return res, nil
}

func (s *Service) saveSnapshot(domain, content string) error {
	dir := s.historyDir(domain)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return apierr.Internal(fmt.Sprintf("create env history dir: %v", err))
	}

	seq := revSeq.Add(1)
	id := fmt.Sprintf("%s-%06d", time.Now().UTC().Format("20060102T150405.000000000Z"), seq%1000000)
	snapPath := filepath.Join(dir, id+".env")
	if err := os.WriteFile(snapPath, []byte(content), 0o600); err != nil {
		return apierr.Internal(fmt.Sprintf("write env snapshot: %v", err))
	}

	// Prune older revisions beyond maxRevisions.
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}
	var names []string
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".env") {
			names = append(names, entry.Name())
		}
	}
	sort.Sort(sort.Reverse(sort.StringSlice(names)))
	for i := maxRevisions; i < len(names); i++ {
		_ = os.Remove(filepath.Join(dir, names[i]))
	}
	return nil
}

func (s *Service) reloadSiteWorkers(ctx context.Context, domain string) {
	mgr := workers.New(s.cfg, s.audit)
	list, err := mgr.List(ctx, domain)
	if err != nil {
		return
	}
	for _, w := range list {
		if w.Status == workers.StatusActive {
			_, _ = mgr.Action(ctx, domain, w.Name, "restart")
		}
	}
}

func (s *Service) recordAudit(action, target, details string) {
	if s.audit == nil {
		return
	}
	_ = s.audit.Append(audit.Record{
		TS:     time.Now().UTC(),
		Action: action,
		Params: map[string]any{"target": target, "details": details},
		Result: audit.ResultAccepted,
	})
}

func parseRevisionTimestamp(id string, fallback time.Time) time.Time {
	// Expected format: 20060102T150405.000000000Z-000001
	if idx := strings.Index(id, "-"); idx > 0 {
		if t, err := time.Parse("20060102T150405.000000000Z", id[:idx]); err == nil {
			return t
		}
	}
	if t, err := time.Parse("20060102T150405.000000000Z", id); err == nil {
		return t
	}
	return fallback.UTC()
}

// ParseEnv parses .env content into structured key/value entries, ignoring comments and blank lines.
func ParseEnv(raw string) []Entry {
	entries := make([]Entry, 0)
	seen := make(map[string]int)

	for _, line := range strings.Split(normalizeNewlines(raw), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			continue
		}
		if strings.HasPrefix(trimmed, "export ") {
			trimmed = strings.TrimSpace(strings.TrimPrefix(trimmed, "export "))
		}
		key, val, ok := strings.Cut(trimmed, "=")
		if !ok {
			continue
		}
		key = strings.TrimSpace(key)
		if key == "" {
			continue
		}
		parsedVal := unquoteEnvValue(strings.TrimSpace(val))
		if idx, exists := seen[key]; exists {
			entries[idx].Value = parsedVal
		} else {
			seen[key] = len(entries)
			entries = append(entries, Entry{Key: key, Value: parsedVal})
		}
	}
	return entries
}

func unquoteEnvValue(val string) string {
	if len(val) >= 2 {
		if val[0] == '"' && val[len(val)-1] == '"' {
			if unquoted, err := strconv.Unquote(val); err == nil {
				return unquoted
			}
			return val[1 : len(val)-1]
		}
		if val[0] == '\'' && val[len(val)-1] == '\'' {
			return val[1 : len(val)-1]
		}
	}
	// Strip inline comment on unquoted value.
	if idx := strings.Index(val, " #"); idx >= 0 {
		val = strings.TrimSpace(val[:idx])
	}
	return val
}

func formatEnvValue(val string) string {
	if val == "" {
		return ""
	}
	if strings.ContainsAny(val, " \t\n\r#\"'\\$") {
		return strconv.Quote(val)
	}
	return val
}

func renderPreservingComments(existingRaw string, entries []Entry) string {
	desired := make(map[string]string, len(entries))
	order := make([]string, 0, len(entries))
	for _, e := range entries {
		k := strings.TrimSpace(e.Key)
		if k == "" {
			continue
		}
		if _, exists := desired[k]; !exists {
			order = append(order, k)
		}
		desired[k] = e.Value
	}

	if strings.TrimSpace(existingRaw) == "" {
		var b strings.Builder
		for _, k := range order {
			b.WriteString(k)
			b.WriteByte('=')
			b.WriteString(formatEnvValue(desired[k]))
			b.WriteByte('\n')
		}
		return b.String()
	}

	written := make(map[string]bool, len(desired))
	var lines []string
	for _, line := range strings.Split(strings.TrimRight(normalizeNewlines(existingRaw), "\n"), "\n") {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") {
			lines = append(lines, line)
			continue
		}
		check := trimmed
		prefix := ""
		if strings.HasPrefix(check, "export ") {
			check = strings.TrimSpace(strings.TrimPrefix(check, "export "))
			prefix = "export "
		}
		key, _, ok := strings.Cut(check, "=")
		if !ok {
			lines = append(lines, line)
			continue
		}
		key = strings.TrimSpace(key)
		newVal, keep := desired[key]
		if !keep {
			// Removed key: omit line.
			continue
		}
		written[key] = true
		lines = append(lines, fmt.Sprintf("%s%s=%s", prefix, key, formatEnvValue(newVal)))
	}

	for _, k := range order {
		if !written[k] {
			lines = append(lines, fmt.Sprintf("%s=%s", k, formatEnvValue(desired[k])))
		}
	}

	if len(lines) == 0 {
		return ""
	}
	return strings.Join(lines, "\n") + "\n"
}

func normalizeNewlines(s string) string {
	return strings.ReplaceAll(s, "\r\n", "\n")
}
