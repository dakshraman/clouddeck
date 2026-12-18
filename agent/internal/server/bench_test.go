package server

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/sites"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/tasks"
)

func BenchmarkHandleHealth(b *testing.B) {
	s := &Server{cfg: config.Config{DryRun: true}}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		req := httptest.NewRequest(http.MethodGet, "/v1/health", nil)
		rec := httptest.NewRecorder()
		s.handleHealth(rec, req)
		if rec.Code != http.StatusOK {
			b.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
	}
}

func BenchmarkHandleSystem(b *testing.B) {
	s := &Server{cfg: config.Config{DryRun: true}}
	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		req := httptest.NewRequest(http.MethodGet, "/v1/system", nil)
		rec := httptest.NewRecorder()
		s.handleSystem(rec, req)
		if rec.Code != http.StatusOK {
			b.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
	}
}

func BenchmarkHandleListSites(b *testing.B) {
	for _, count := range []int{0, 10, 100, 500} {
		b.Run(fmt.Sprintf("sites=%d", count), func(b *testing.B) {
			s := newBenchSiteServer(b, count)
			b.ReportAllocs()
			b.ResetTimer()
			for i := 0; i < b.N; i++ {
				req := httptest.NewRequest(http.MethodGet, "/v1/sites", nil)
				rec := httptest.NewRecorder()
				s.handleListSites(rec, req)
				if rec.Code != http.StatusOK {
					b.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
				}
			}
		})
	}
}

func newBenchSiteServer(b *testing.B, siteCount int) *Server {
	b.Helper()
	dir := b.TempDir()

	st, err := store.Open(filepath.Join(dir, "store.db"))
	if err != nil {
		b.Fatalf("store.Open: %v", err)
	}

	auditLog, err := audit.Open(dir)
	if err != nil {
		b.Fatalf("audit.Open: %v", err)
	}

	cfg := config.Config{
		StateDir:      dir,
		NginxSitesDir: filepath.Join(dir, "nginx"),
		Webroot:       filepath.Join(dir, "www"),
		LogDir:        filepath.Join(dir, "logs"),
		DryRun:        true,
		AuthToken:     "bench-token",
	}

	eng := tasks.New(st, context.Background())
	b.Cleanup(eng.Wait)

	siteSvc := sites.New(st, eng, auditLog, cfg)

	now := store.Now()
	for i := 0; i < siteCount; i++ {
		domain := fmt.Sprintf("site-%04d.example.test", i)
		if err := st.CreateSite(store.Site{
			Domain:     domain,
			Root:       filepath.Join(cfg.Webroot, domain),
			PHPVersion: "8.3",
			Status:     store.SiteActive,
			CreatedAt:  now,
			UpdatedAt:  now,
		}); err != nil {
			b.Fatalf("CreateSite(%d): %v", i, err)
		}
	}

	return &Server{
		cfg:   cfg,
		sites: siteSvc,
		audit: auditLog,
	}
}
