// Package uptime performs periodic and on-demand HTTP/HTTPS health probes
// per site, tracks recent latency and availability history, checks SSL expiry,
// and dispatches alerts on up/down transitions.
package uptime

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"

	"clouddeck/agent/internal/alerts"
	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/sites"
	"clouddeck/agent/internal/store"
)

const (
	maxChecks      = 30
	probeTimeout   = 10 * time.Second
	tickerInterval = 60 * time.Second
)

// CheckRecord represents a single health probe result.
type CheckRecord struct {
	Timestamp  time.Time `json:"timestamp"`
	StatusCode int       `json:"statusCode"`
	LatencyMs  int64     `json:"latencyMs"`
	Up         bool      `json:"up"`
	Error      string    `json:"error,omitempty"`
}

// SiteReport summarizes uptime, latency history, and SSL status for one site.
type SiteReport struct {
	Domain        string        `json:"domain"`
	Up            bool          `json:"up"`
	Status        string        `json:"status"` // "up", "down", "unknown"
	UptimePercent float64       `json:"uptimePercent"`
	SSLDaysLeft   *int          `json:"sslDaysLeft,omitempty"`
	LastChecked   *time.Time    `json:"lastChecked,omitempty"`
	Checks        []CheckRecord `json:"checks"`
}

// SummaryReport aggregates uptime across all managed sites.
type SummaryReport struct {
	TotalSites   int          `json:"totalSites"`
	UpCount      int          `json:"upCount"`
	DownCount    int          `json:"downCount"`
	UnknownCount int          `json:"unknownCount"`
	Sites        []SiteReport `json:"sites"`
}

// Service manages per-site uptime probing and history.
type Service struct {
	cfg            config.Config
	st             *store.Store
	alerts         *alerts.Service
	client         *http.Client
	filePath       string
	tickerInterval time.Duration

	mu       sync.RWMutex
	history  map[string][]CheckRecord
	sslDays  map[string]*int
	stopCh   chan struct{}
	stopOnce sync.Once

	probeFn func(ctx context.Context, site store.Site) CheckRecord
	sslFn   func(ctx context.Context, domain string) *int
}

// New creates an uptime monitoring Service and loads any persisted check history.
func New(cfg config.Config, st *store.Store, alertSvc *alerts.Service) *Service {
	var filePath string
	if cfg.StateDir != "" {
		filePath = filepath.Join(cfg.StateDir, "uptime.json")
	}

	s := &Service{
		cfg:            cfg,
		st:             st,
		alerts:         alertSvc,
		filePath:       filePath,
		tickerInterval: tickerInterval,
		history:        make(map[string][]CheckRecord),
		sslDays:        make(map[string]*int),
		stopCh:         make(chan struct{}),
		client: &http.Client{
			Timeout: probeTimeout,
			Transport: &http.Transport{
				TLSClientConfig: &tls.Config{InsecureSkipVerify: false},
			},
		},
	}
	s.probeFn = s.defaultProbe
	s.sslFn = s.defaultSSLDaysLeft
	s.load()
	return s
}

// Start launches the 60s background probe ticker unless DryRun is enabled.
func (s *Service) Start() {
	if s.cfg.DryRun {
		return
	}
	interval := s.tickerInterval
	if interval <= 0 {
		interval = tickerInterval
	}
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-s.stopCh:
				return
			case <-ticker.C:
				ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
				s.checkAll(ctx)
				cancel()
			}
		}
	}()
}

// Stop halts the background probe ticker.
func (s *Service) Stop() {
	s.stopOnce.Do(func() {
		close(s.stopCh)
	})
}

func (s *Service) checkAll(ctx context.Context) {
	if s.st == nil {
		return
	}
	for _, site := range s.st.ListSites() {
		if ctx.Err() != nil {
			return
		}
		_, _ = s.CheckSite(ctx, site.Domain)
	}
}

// CheckSite runs an immediate health probe for the given domain, records the
// result (retaining the last 30 checks), and dispatches an alert on state
// transitions (up->down or down->up).
func (s *Service) CheckSite(ctx context.Context, rawDomain string) (SiteReport, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return SiteReport{}, err
	}

	var site store.Site
	if s.st != nil {
		var ok bool
		site, ok = s.st.GetSite(domain)
		if !ok {
			return SiteReport{}, apierr.NotFound("site_not_found", fmt.Sprintf("site %q does not exist", domain))
		}
	} else {
		site = store.Site{Domain: domain}
	}

	rec := s.probeFn(ctx, site)

	var sslPtr *int
	if site.SSL.Enabled && !s.cfg.DryRun {
		sslPtr = s.sslFn(ctx, domain)
	}

	var transition string // "", "down", "up"
	s.mu.Lock()
	prev := s.history[domain]
	if len(prev) > 0 {
		wasUp := prev[len(prev)-1].Up
		if wasUp && !rec.Up {
			transition = "down"
		} else if !wasUp && rec.Up {
			transition = "up"
		}
	}
	updated := append(prev, rec)
	if len(updated) > maxChecks {
		updated = updated[len(updated)-maxChecks:]
	}
	s.history[domain] = updated
	if sslPtr != nil {
		s.sslDays[domain] = sslPtr
	}
	report := buildReport(domain, updated, s.sslDays[domain])
	s.mu.Unlock()

	s.save()

	if transition != "" && s.alerts != nil {
		s.emitTransitionAlert(ctx, domain, transition, rec)
	}

	return report, nil
}

// GetReport returns the stored uptime report for a single site.
func (s *Service) GetReport(rawDomain string) (SiteReport, error) {
	domain, err := sites.ValidateDomain(rawDomain)
	if err != nil {
		return SiteReport{}, err
	}

	if s.st != nil {
		if _, ok := s.st.GetSite(domain); !ok {
			return SiteReport{}, apierr.NotFound("site_not_found", fmt.Sprintf("site %q does not exist", domain))
		}
	}

	s.mu.RLock()
	defer s.mu.RUnlock()
	return buildReport(domain, s.history[domain], s.sslDays[domain]), nil
}

// Summary returns the aggregated uptime status across all managed sites.
func (s *Service) Summary(ctx context.Context) (SummaryReport, error) {
	if err := ctx.Err(); err != nil {
		return SummaryReport{}, err
	}

	summary := SummaryReport{
		Sites: []SiteReport{},
	}

	s.mu.RLock()
	defer s.mu.RUnlock()

	if s.st != nil {
		siteList := s.st.ListSites()
		summary.TotalSites = len(siteList)
		for _, site := range siteList {
			rep := buildReport(site.Domain, s.history[site.Domain], s.sslDays[site.Domain])
			summary.Sites = append(summary.Sites, rep)
			switch rep.Status {
			case "up":
				summary.UpCount++
			case "down":
				summary.DownCount++
			default:
				summary.UnknownCount++
			}
		}
		return summary, nil
	}

	for domain, checks := range s.history {
		rep := buildReport(domain, checks, s.sslDays[domain])
		summary.TotalSites++
		summary.Sites = append(summary.Sites, rep)
		switch rep.Status {
		case "up":
			summary.UpCount++
		case "down":
			summary.DownCount++
		default:
			summary.UnknownCount++
		}
	}
	return summary, nil
}

func (s *Service) emitTransitionAlert(ctx context.Context, domain, transition string, rec CheckRecord) {
	var alert alerts.Alert
	if transition == "down" {
		msg := fmt.Sprintf("Site %s is DOWN (status %d)", domain, rec.StatusCode)
		if rec.Error != "" {
			msg = fmt.Sprintf("Site %s is DOWN: %s", domain, rec.Error)
		}
		alert = alerts.Alert{
			Type:      "service",
			Severity:  "critical",
			Title:     fmt.Sprintf("Site Down: %s", domain),
			Message:   msg,
			Timestamp: rec.Timestamp,
			Metrics: map[string]any{
				"domain":     domain,
				"statusCode": rec.StatusCode,
				"latencyMs":  rec.LatencyMs,
			},
		}
	} else {
		alert = alerts.Alert{
			Type:      "service",
			Severity:  "info",
			Title:     fmt.Sprintf("Site Recovered: %s", domain),
			Message:   fmt.Sprintf("Site %s is back UP (HTTP %d in %dms)", domain, rec.StatusCode, rec.LatencyMs),
			Timestamp: rec.Timestamp,
			Metrics: map[string]any{
				"domain":     domain,
				"statusCode": rec.StatusCode,
				"latencyMs":  rec.LatencyMs,
			},
		}
	}
	s.alerts.Dispatch(ctx, alert)
}

func (s *Service) defaultProbe(ctx context.Context, site store.Site) CheckRecord {
	now := time.Now().UTC()
	if s.cfg.DryRun {
		return CheckRecord{
			Timestamp:  now,
			StatusCode: http.StatusOK,
			LatencyMs:  12,
			Up:         true,
		}
	}

	scheme := "http"
	if site.SSL.Enabled {
		scheme = "https"
	}
	targetURL := scheme + "://" + site.Domain + "/"

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL, nil)
	if err != nil {
		return CheckRecord{
			Timestamp: now,
			Up:        false,
			Error:     err.Error(),
		}
	}
	req.Header.Set("User-Agent", "CloudDeck-Uptime/1.0")

	start := time.Now()
	resp, err := s.client.Do(req)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		return CheckRecord{
			Timestamp: now,
			LatencyMs: latency,
			Up:        false,
			Error:     err.Error(),
		}
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	_ = resp.Body.Close()

	up := resp.StatusCode >= 200 && resp.StatusCode < 500
	var errMsg string
	if !up {
		errMsg = fmt.Sprintf("HTTP %d", resp.StatusCode)
	}
	return CheckRecord{
		Timestamp:  now,
		StatusCode: resp.StatusCode,
		LatencyMs:  latency,
		Up:         up,
		Error:      errMsg,
	}
}

func (s *Service) defaultSSLDaysLeft(ctx context.Context, domain string) *int {
	dialer := &net.Dialer{Timeout: 5 * time.Second}
	rawConn, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort(domain, "443"))
	if err != nil {
		return nil
	}
	tlsConn := tls.Client(rawConn, &tls.Config{ServerName: domain})
	defer tlsConn.Close()

	if err := tlsConn.HandshakeContext(ctx); err != nil {
		return nil
	}
	certs := tlsConn.ConnectionState().PeerCertificates
	if len(certs) == 0 {
		return nil
	}
	days := int(time.Until(certs[0].NotAfter).Hours() / 24)
	return &days
}

func buildReport(domain string, checks []CheckRecord, sslDays *int) SiteReport {
	copied := make([]CheckRecord, len(checks))
	copy(copied, checks)

	rep := SiteReport{
		Domain:      domain,
		Status:      "unknown",
		SSLDaysLeft: sslDays,
		Checks:      copied,
	}
	if len(copied) == 0 {
		return rep
	}

	var upCount int
	for _, c := range copied {
		if c.Up {
			upCount++
		}
	}
	latest := copied[len(copied)-1]
	ts := latest.Timestamp
	rep.Up = latest.Up
	if latest.Up {
		rep.Status = "up"
	} else {
		rep.Status = "down"
	}
	rep.LastChecked = &ts
	rep.UptimePercent = math.Round((float64(upCount)/float64(len(copied)))*10000) / 100
	return rep
}

type persistedState struct {
	History map[string][]CheckRecord `json:"history"`
	SSLDays map[string]*int          `json:"sslDays,omitempty"`
}

func (s *Service) load() {
	if s.filePath == "" {
		return
	}
	data, err := os.ReadFile(s.filePath)
	if err != nil {
		return
	}
	var st persistedState
	if err := json.Unmarshal(data, &st); err != nil {
		return
	}
	if st.History != nil {
		s.history = st.History
	}
	if st.SSLDays != nil {
		s.sslDays = st.SSLDays
	}
}

func (s *Service) save() {
	if s.filePath == "" {
		return
	}
	s.mu.RLock()
	st := persistedState{
		History: s.history,
		SSLDays: s.sslDays,
	}
	data, err := json.MarshalIndent(st, "", "  ")
	s.mu.RUnlock()
	if err != nil {
		return
	}
	_ = os.MkdirAll(filepath.Dir(s.filePath), 0o755)
	_ = os.WriteFile(s.filePath, data, 0o644)
}
