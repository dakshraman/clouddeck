package server

import (
	"net/http"
	"strconv"
	"strings"
	"sync"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/traffic"
	"clouddeck/agent/internal/uptime"
)

var (
	uptimeMu       sync.Mutex
	uptimeRegistry = make(map[*Server]*uptime.Service)
)

func (s *Server) storeRef() *store.Store {
	if s.eng == nil {
		return nil
	}
	return s.eng.Store()
}

func (s *Server) trafficService() *traffic.Service {
	return traffic.New(s.cfg, s.storeRef())
}

func (s *Server) uptimeService() *uptime.Service {
	uptimeMu.Lock()
	defer uptimeMu.Unlock()
	if svc, ok := uptimeRegistry[s]; ok {
		return svc
	}
	svc := uptime.New(s.cfg, s.storeRef(), s.alerts)
	uptimeRegistry[s] = svc
	return svc
}

// startUptimeMonitor initializes and starts the background uptime probe ticker.
// Call this from New() in server.go alongside s.alerts.Start().
func (s *Server) startUptimeMonitor() {
	s.uptimeService().Start()
}

// handleGetSiteTraffic inspects Nginx access and error logs for a site.
func (s *Server) handleGetSiteTraffic(w http.ResponseWriter, r *http.Request) {
	domain := strings.TrimSpace(r.PathValue("domain"))
	if domain == "" {
		writeError(w, apierr.BadRequest("missing_domain", "domain is required"))
		return
	}

	q := r.URL.Query()
	var minLatencyMs float64
	if raw := strings.TrimSpace(q.Get("minLatencyMs")); raw != "" {
		parsed, err := strconv.ParseFloat(raw, 64)
		if err != nil || parsed < 0 {
			writeError(w, apierr.BadRequest("invalid_min_latency", "minLatencyMs must be a non-negative number"))
			return
		}
		minLatencyMs = parsed
	}

	var limit int
	if raw := strings.TrimSpace(q.Get("limit")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 {
			writeError(w, apierr.BadRequest("invalid_limit", "limit must be a positive integer"))
			return
		}
		limit = parsed
	}

	opts := traffic.InspectOptions{
		StatusClass:  q.Get("statusClass"),
		MinLatencyMs: minLatencyMs,
		Query:        q.Get("q"),
		Limit:        limit,
	}

	report, err := s.trafficService().Inspect(r.Context(), domain, opts)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}

// handleGetSiteUptime returns the recorded uptime history for a site.
func (s *Server) handleGetSiteUptime(w http.ResponseWriter, r *http.Request) {
	domain := strings.TrimSpace(r.PathValue("domain"))
	if domain == "" {
		writeError(w, apierr.BadRequest("missing_domain", "domain is required"))
		return
	}

	report, err := s.uptimeService().GetReport(domain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}

// handleCheckSiteUptime triggers an immediate HTTP/HTTPS probe for a site.
func (s *Server) handleCheckSiteUptime(w http.ResponseWriter, r *http.Request) {
	domain := strings.TrimSpace(r.PathValue("domain"))
	if domain == "" {
		writeError(w, apierr.BadRequest("missing_domain", "domain is required"))
		return
	}

	report, err := s.uptimeService().CheckSite(r.Context(), domain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}

// handleGetUptimeSummary returns aggregated uptime across all managed sites.
func (s *Server) handleGetUptimeSummary(w http.ResponseWriter, r *http.Request) {
	summary, err := s.uptimeService().Summary(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, summary)
}
