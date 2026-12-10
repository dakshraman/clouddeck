// Package preview manages isolated Git branch preview environments per site.
package preview

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"text/template"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/safeexec"
	"clouddeck/agent/internal/sites"
	"clouddeck/agent/internal/store"
)

const (
	StatusActive = "active"
	TaskCreate   = "preview.create"
	TaskDelete   = "preview.delete"
)

var (
	hostnameRe  = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$`)
	slugRe      = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)
	nonSlugRe   = regexp.MustCompile(`[^a-z0-9]+`)
	multiDashRe = regexp.MustCompile(`-{2,}`)
	metaMu      sync.Mutex
)

// SiteGetter looks up a hosted site by domain.
type SiteGetter interface {
	Get(domain string) (store.Site, error)
}

// GitGetter looks up a site's Git configuration by domain.
type GitGetter interface {
	Get(domain string) (store.GitConfig, error)
}

// Preview describes an isolated branch preview environment for a site.
type Preview struct {
	Slug          string    `json:"slug"`
	Branch        string    `json:"branch"`
	PreviewDomain string    `json:"previewDomain"`
	Root          string    `json:"root"`
	VhostPath     string    `json:"vhostPath"`
	Status        string    `json:"status"`
	CreatedAt     time.Time `json:"createdAt"`
}

// Service manages branch preview environments.
type Service struct {
	cfg   config.Config
	sites SiteGetter
	git   GitGetter
	audit *audit.Log
}

// New creates a preview environment service.
func New(cfg config.Config, siteSvc SiteGetter, gitSvc GitGetter, auditLog *audit.Log) *Service {
	return &Service{
		cfg:   cfg,
		sites: siteSvc,
		git:   gitSvc,
		audit: auditLog,
	}
}

// SlugifyBranch converts a Git branch name into a DNS-safe lowercase slug (a-z0-9-).
func SlugifyBranch(branch string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(branch))
	s = nonSlugRe.ReplaceAllString(s, "-")
	s = multiDashRe.ReplaceAllString(s, "-")
	s = strings.Trim(s, "-")
	if len(s) > 63 {
		s = strings.TrimRight(s[:63], "-")
	}
	if s == "" || !slugRe.MatchString(s) {
		return "", apierr.BadRequest("invalid_branch", fmt.Sprintf("branch %q cannot be converted to a valid preview slug", branch))
	}
	return s, nil
}

// ValidateHostname normalizes and validates a preview hostname.
func ValidateHostname(raw string) (string, error) {
	host := strings.ToLower(strings.TrimSpace(raw))
	if len(host) == 0 || len(host) > 253 || !hostnameRe.MatchString(host) {
		return "", apierr.BadRequest("invalid_preview_domain", fmt.Sprintf("invalid preview domain %q", raw))
	}
	return host, nil
}

// List returns all active branch previews for a site.
func (s *Service) List(rawDomain string) ([]Preview, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return nil, err
	}
	if s.sites != nil {
		if _, err := s.sites.Get(domain); err != nil {
			return nil, err
		}
	}

	metaMu.Lock()
	defer metaMu.Unlock()

	previews, err := s.readMeta(domain)
	if err != nil {
		return nil, err
	}
	sort.Slice(previews, func(i, j int) bool {
		return previews[i].CreatedAt.After(previews[j].CreatedAt)
	})
	return previews, nil
}

// Create provisions an isolated branch preview environment for a site.
func (s *Service) Create(ctx context.Context, rawDomain, rawBranch, rawPreviewDomain string) (Preview, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return Preview{}, err
	}

	var site store.Site
	if s.sites != nil {
		site, err = s.sites.Get(domain)
		if err != nil {
			return Preview{}, err
		}
	} else {
		site = store.Site{Domain: domain}
	}

	branch := strings.TrimSpace(rawBranch)
	if branch == "" {
		return Preview{}, apierr.BadRequest("missing_branch", "branch is required")
	}
	if strings.HasPrefix(branch, "-") || strings.ContainsAny(branch, " \t\r\n") || strings.Contains(branch, "..") {
		return Preview{}, apierr.BadRequest("invalid_branch", fmt.Sprintf("invalid branch name %q", rawBranch))
	}

	slug, err := SlugifyBranch(branch)
	if err != nil {
		return Preview{}, err
	}

	previewDomain := strings.TrimSpace(rawPreviewDomain)
	if previewDomain == "" {
		previewDomain = slug + "." + domain
	}
	previewDomain, err = ValidateHostname(previewDomain)
	if err != nil {
		return Preview{}, err
	}

	metaMu.Lock()
	existing, err := s.readMeta(domain)
	if err != nil {
		metaMu.Unlock()
		return Preview{}, err
	}
	for _, p := range existing {
		if p.Slug == slug {
			metaMu.Unlock()
			return Preview{}, apierr.Conflict("preview_exists", fmt.Sprintf("preview for slug %q already exists", slug))
		}
		if p.PreviewDomain == previewDomain {
			metaMu.Unlock()
			return Preview{}, apierr.Conflict("preview_domain_exists", fmt.Sprintf("preview domain %q is already in use", previewDomain))
		}
	}
	metaMu.Unlock()

	previewRoot := filepath.Join(s.cfg.StateDir, "previews", domain, slug)
	vhostPath := filepath.Join(s.cfg.NginxSitesDir, fmt.Sprintf("clouddeck-preview-%s-%s.conf", domain, slug))

	if !s.cfg.DryRun {
		if s.git == nil {
			return Preview{}, apierr.Internal("git service is not configured")
		}
		gitCfg, err := s.git.Get(domain)
		if err != nil {
			return Preview{}, err
		}
		if strings.TrimSpace(gitCfg.RepoURL) == "" {
			return Preview{}, apierr.BadRequest("git_not_configured", "git repository is not configured for this site")
		}

		if err := s.checkoutBranch(ctx, gitCfg, branch, previewRoot); err != nil {
			return Preview{}, apierr.Internal(fmt.Sprintf("checkout branch %q: %v", branch, err))
		}

		if err := os.MkdirAll(s.cfg.NginxSitesDir, 0o755); err != nil {
			_ = os.RemoveAll(previewRoot)
			return Preview{}, apierr.Internal(fmt.Sprintf("create nginx sites dir: %v", err))
		}

		conf := s.renderNginxConfig(site, previewDomain, previewRoot)
		if err := os.WriteFile(vhostPath, []byte(conf), 0o644); err != nil {
			_ = os.RemoveAll(previewRoot)
			return Preview{}, apierr.Internal(fmt.Sprintf("write nginx config: %v", err))
		}

		if err := s.testAndReloadNginx(ctx); err != nil {
			_ = os.Remove(vhostPath)
			_ = os.RemoveAll(previewRoot)
			return Preview{}, apierr.Internal(fmt.Sprintf("apply nginx config: %v", err))
		}
	}

	item := Preview{
		Slug:          slug,
		Branch:        branch,
		PreviewDomain: previewDomain,
		Root:          previewRoot,
		VhostPath:     vhostPath,
		Status:        StatusActive,
		CreatedAt:     time.Now().UTC(),
	}

	metaMu.Lock()
	defer metaMu.Unlock()

	latest, err := s.readMeta(domain)
	if err != nil {
		return Preview{}, err
	}
	for _, p := range latest {
		if p.Slug == slug {
			return Preview{}, apierr.Conflict("preview_exists", fmt.Sprintf("preview for slug %q already exists", slug))
		}
	}
	latest = append(latest, item)
	if err := s.writeMeta(domain, latest); err != nil {
		return Preview{}, apierr.Internal(fmt.Sprintf("persist preview metadata: %v", err))
	}

	s.recordAudit(TaskCreate, map[string]any{
		"domain":        domain,
		"branch":        branch,
		"slug":          slug,
		"previewDomain": previewDomain,
	}, audit.ResultAccepted)

	return item, nil
}

// Delete tears down a branch preview environment, removing its Nginx vhost,
// reloading Nginx, and deleting its checkout directory and metadata.
func (s *Service) Delete(ctx context.Context, rawDomain, rawSlug string) error {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return err
	}
	slug := strings.ToLower(strings.TrimSpace(rawSlug))
	if !slugRe.MatchString(slug) {
		return apierr.BadRequest("invalid_slug", fmt.Sprintf("invalid preview slug %q", rawSlug))
	}

	metaMu.Lock()
	previews, err := s.readMeta(domain)
	if err != nil {
		metaMu.Unlock()
		return err
	}
	idx := -1
	for i, p := range previews {
		if p.Slug == slug {
			idx = i
			break
		}
	}
	if idx == -1 {
		metaMu.Unlock()
		return apierr.NotFound("preview_not_found", fmt.Sprintf("preview %q not found for %s", slug, domain))
	}
	target := previews[idx]
	metaMu.Unlock()

	if target.VhostPath != "" {
		if err := os.Remove(target.VhostPath); err != nil && !errors.Is(err, os.ErrNotExist) {
			return apierr.Internal(fmt.Sprintf("remove nginx vhost: %v", err))
		}
	}

	if !s.cfg.DryRun {
		if err := s.testAndReloadNginx(ctx); err != nil {
			return apierr.Internal(fmt.Sprintf("reload nginx: %v", err))
		}
	}

	if target.Root != "" {
		if err := os.RemoveAll(target.Root); err != nil {
			return apierr.Internal(fmt.Sprintf("remove preview directory: %v", err))
		}
	}

	metaMu.Lock()
	defer metaMu.Unlock()

	latest, err := s.readMeta(domain)
	if err != nil {
		return err
	}
	filtered := make([]Preview, 0, len(latest))
	for _, p := range latest {
		if p.Slug != slug {
			filtered = append(filtered, p)
		}
	}
	if err := s.writeMeta(domain, filtered); err != nil {
		return apierr.Internal(fmt.Sprintf("update preview metadata: %v", err))
	}

	s.recordAudit(TaskDelete, map[string]any{
		"domain": domain,
		"slug":   slug,
	}, audit.ResultAccepted)

	return nil
}

func (s *Service) metaPath(domain string) string {
	return filepath.Join(s.cfg.StateDir, "previews", domain+".json")
}

func (s *Service) readMeta(domain string) ([]Preview, error) {
	path := s.metaPath(domain)
	raw, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []Preview{}, nil
		}
		return nil, apierr.Internal(fmt.Sprintf("read preview metadata: %v", err))
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return []Preview{}, nil
	}
	var previews []Preview
	if err := json.Unmarshal(raw, &previews); err != nil {
		return nil, apierr.Internal(fmt.Sprintf("decode preview metadata: %v", err))
	}
	if previews == nil {
		return []Preview{}, nil
	}
	return previews, nil
}

func (s *Service) writeMeta(domain string, previews []Preview) error {
	path := s.metaPath(domain)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	if previews == nil {
		previews = []Preview{}
	}
	data, err := json.MarshalIndent(previews, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), domain+".json.tmp.*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return os.Rename(tmpName, path)
}

func (s *Service) checkoutBranch(ctx context.Context, gitCfg store.GitConfig, branch, previewRoot string) error {
	env := os.Environ()
	env = append(env, "GIT_TERMINAL_PROMPT=0")
	if gitCfg.DeployKeyPrivate != "" {
		sshCmd := fmt.Sprintf("ssh -i %s -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null", gitCfg.DeployKeyPrivate)
		env = append(env, "GIT_SSH_COMMAND="+sshCmd)
	}

	dotGit := filepath.Join(previewRoot, ".git")
	if fi, err := os.Stat(dotGit); err == nil && fi.IsDir() {
		commands := [][]string{
			{"git", "fetch", "--depth=50", "origin", branch},
			{"git", "checkout", "-f", "-B", branch, "origin/" + branch},
		}
		for _, args := range commands {
			cmd := exec.CommandContext(ctx, args[0], args[1:]...)
			cmd.Dir = previewRoot
			cmd.Env = env
			if out, err := cmd.CombinedOutput(); err != nil {
				return fmt.Errorf("%s: %w (%s)", strings.Join(args, " "), err, strings.TrimSpace(string(out)))
			}
		}
		return nil
	}

	if err := os.MkdirAll(filepath.Dir(previewRoot), 0o755); err != nil {
		return err
	}
	cmd := exec.CommandContext(ctx, "git", "clone", "--branch", branch, "--depth=50", gitCfg.RepoURL, previewRoot)
	cmd.Env = env
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("git clone: %w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func (s *Service) testAndReloadNginx(ctx context.Context) error {
	noop := func(string, string) {}
	if err := safeexec.Run(ctx, s.cfg.DryRun, noop, "nginx", "-t"); err != nil {
		return fmt.Errorf("nginx -t: %w", err)
	}
	if err := safeexec.Run(ctx, s.cfg.DryRun, noop, "systemctl", "reload", "nginx"); err != nil {
		if err2 := safeexec.Run(ctx, s.cfg.DryRun, noop, "nginx", "-s", "reload"); err2 != nil {
			return fmt.Errorf("reload nginx: %w", err2)
		}
	}
	return nil
}

func (s *Service) renderNginxConfig(site store.Site, previewDomain, previewRoot string) string {
	docRoot := previewRoot
	if fi, err := os.Stat(filepath.Join(previewRoot, "public")); err == nil && fi.IsDir() {
		docRoot = filepath.Join(previewRoot, "public")
	}

	var fpmSock string
	if site.PHPVersion != "" && site.PHPVersion != "none" && s.cfg.PHPFpmSock != "" {
		fpmSock = strings.ReplaceAll(s.cfg.PHPFpmSock, "{{version}}", site.PHPVersion)
	}

	data := struct {
		PreviewDomain string
		Root          string
		LogDir        string
		FpmSock       string
	}{
		PreviewDomain: previewDomain,
		Root:          docRoot,
		LogDir:        s.cfg.LogDir,
		FpmSock:       fpmSock,
	}

	var b bytes.Buffer
	_ = previewNginxTemplate.Execute(&b, data)
	return b.String()
}

func (s *Service) recordAudit(action string, params map[string]any, result string) {
	if s.audit == nil {
		return
	}
	_ = s.audit.Append(audit.Record{
		Action: action,
		Params: params,
		Result: result,
	})
}

var previewNginxTemplate = template.Must(template.New("preview-nginx").Parse(`# managed-by: clouddeck-preview
server {
    listen 80;
    listen [::]:80;
    server_name {{ .PreviewDomain }};

    root {{ .Root }};
    index index.php index.html index.htm;
{{ if .LogDir }}
    access_log {{ .LogDir }}/{{ .PreviewDomain }}.access.log;
    error_log {{ .LogDir }}/{{ .PreviewDomain }}.error.log;
{{ end }}
    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }
{{ if .FpmSock }}
    location ~ \.php$ {
        include snippets/fastcgi-php.conf;
        fastcgi_pass unix:{{ .FpmSock }};
    }
{{ end }}
    location ~ /\.ht {
        deny all;
    }
}
`))
