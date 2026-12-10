package preview

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/store"
)

type stubSites struct {
	sites map[string]store.Site
}

func (s *stubSites) Get(domain string) (store.Site, error) {
	site, ok := s.sites[domain]
	if !ok {
		return store.Site{}, apierr.NotFound("site_not_found", "site not found")
	}
	return site, nil
}

type stubGit struct {
	cfgs map[string]store.GitConfig
}

func (g *stubGit) Get(domain string) (store.GitConfig, error) {
	cfg, ok := g.cfgs[domain]
	if !ok {
		return store.GitConfig{}, apierr.NotFound("site_not_found", "git not found")
	}
	return cfg, nil
}

func TestSlugifyBranch(t *testing.T) {
	cases := []struct {
		in      string
		want    string
		wantErr bool
	}{
		{in: "main", want: "main"},
		{in: "feature/Login_Page", want: "feature-login-page"},
		{in: "feat/PR-123--fix!!", want: "feat-pr-123-fix"},
		{in: "  Release/v1.2.3  ", want: "release-v1-2-3"},
		{in: "///---", wantErr: true},
		{in: "", wantErr: true},
	}

	for _, tc := range cases {
		got, err := SlugifyBranch(tc.in)
		if tc.wantErr {
			if err == nil {
				t.Fatalf("SlugifyBranch(%q) expected error, got %q", tc.in, got)
			}
			continue
		}
		if err != nil {
			t.Fatalf("SlugifyBranch(%q) unexpected error: %v", tc.in, err)
		}
		if got != tc.want {
			t.Fatalf("SlugifyBranch(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestValidateHostname(t *testing.T) {
	if got, err := ValidateHostname(" Feat-1.Example.COM "); err != nil || got != "feat-1.example.com" {
		t.Fatalf("ValidateHostname valid case got (%q, %v)", got, err)
	}
	for _, bad := range []string{"", "localhost", "-bad.example.com", "bad..example.com", "bad host.com"} {
		if _, err := ValidateHostname(bad); err == nil {
			t.Fatalf("ValidateHostname(%q) expected error", bad)
		}
	}
}

func TestLifecycleDryRun(t *testing.T) {
	dir := t.TempDir()
	cfg := config.Config{
		StateDir:      filepath.Join(dir, "state"),
		NginxSitesDir: filepath.Join(dir, "nginx"),
		LogDir:        filepath.Join(dir, "logs"),
		PHPFpmSock:    "/run/php/php{{version}}-fpm.sock",
		DryRun:        true,
	}
	sitesSvc := &stubSites{
		sites: map[string]store.Site{
			"example.com": {
				Domain:     "example.com",
				Root:       filepath.Join(dir, "www", "example.com"),
				PHPVersion: "8.3",
			},
		},
	}
	gitSvc := &stubGit{
		cfgs: map[string]store.GitConfig{
			"example.com": {RepoURL: "https://github.com/org/repo.git", Branch: "main"},
		},
	}

	svc := New(cfg, sitesSvc, gitSvc, nil)
	ctx := context.Background()

	// Empty list initially
	list, err := svc.List("example.com")
	if err != nil {
		t.Fatalf("List() error: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("expected empty list, got %d", len(list))
	}

	// Create with default preview domain
	p1, err := svc.Create(ctx, "example.com", "feat/new-ui", "")
	if err != nil {
		t.Fatalf("Create() error: %v", err)
	}
	if p1.Slug != "feat-new-ui" {
		t.Fatalf("Slug = %q, want feat-new-ui", p1.Slug)
	}
	if p1.PreviewDomain != "feat-new-ui.example.com" {
		t.Fatalf("PreviewDomain = %q, want feat-new-ui.example.com", p1.PreviewDomain)
	}
	if p1.Status != StatusActive {
		t.Fatalf("Status = %q, want active", p1.Status)
	}

	// Metadata file persisted
	metaFile := filepath.Join(cfg.StateDir, "previews", "example.com.json")
	if _, err := os.Stat(metaFile); err != nil {
		t.Fatalf("expected metadata file %s: %v", metaFile, err)
	}

	// Duplicate slug returns conflict
	if _, err := svc.Create(ctx, "example.com", "feat/new-ui", "other.example.com"); err == nil {
		t.Fatal("expected conflict on duplicate slug")
	} else {
		var apiErr *apierr.Error
		if !errors.As(err, &apiErr) || apiErr.Status != 409 {
			t.Fatalf("expected 409 conflict, got %v", err)
		}
	}

	// Create with custom preview domain
	p2, err := svc.Create(ctx, "example.com", "fix/api", "api-preview.example.com")
	if err != nil {
		t.Fatalf("Create(p2) error: %v", err)
	}
	if p2.PreviewDomain != "api-preview.example.com" {
		t.Fatalf("PreviewDomain = %q, want api-preview.example.com", p2.PreviewDomain)
	}

	list, err = svc.List("example.com")
	if err != nil || len(list) != 2 {
		t.Fatalf("List() = (%d, %v), want 2 items", len(list), err)
	}

	// Delete first preview
	if err := svc.Delete(ctx, "example.com", "feat-new-ui"); err != nil {
		t.Fatalf("Delete() error: %v", err)
	}
	list, err = svc.List("example.com")
	if err != nil || len(list) != 1 || list[0].Slug != "fix-api" {
		t.Fatalf("after Delete, List() = (%+v, %v)", list, err)
	}

	// Delete missing returns 404
	if err := svc.Delete(ctx, "example.com", "does-not-exist"); err == nil {
		t.Fatal("expected 404 on missing preview")
	} else {
		var apiErr *apierr.Error
		if !errors.As(err, &apiErr) || apiErr.Status != 404 {
			t.Fatalf("expected 404, got %v", err)
		}
	}
}

func TestRenderNginxConfig(t *testing.T) {
	dir := t.TempDir()
	pubDir := filepath.Join(dir, "public")
	if err := os.MkdirAll(pubDir, 0o755); err != nil {
		t.Fatal(err)
	}

	svc := New(config.Config{
		LogDir:     "/var/log/nginx",
		PHPFpmSock: "/run/php/php{{version}}-fpm.sock",
	}, nil, nil, nil)

	conf := svc.renderNginxConfig(store.Site{
		Domain:     "example.com",
		PHPVersion: "8.3",
	}, "pr-42.example.com", dir)

	for _, want := range []string{
		"# managed-by: clouddeck-preview",
		"server_name pr-42.example.com;",
		"root " + pubDir + ";",
		"fastcgi_pass unix:/run/php/php8.3-fpm.sock;",
		"access_log /var/log/nginx/pr-42.example.com.access.log;",
	} {
		if !strings.Contains(conf, want) {
			t.Errorf("rendered nginx config missing %q:\n%s", want, conf)
		}
	}
}
