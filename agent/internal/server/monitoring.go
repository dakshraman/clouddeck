package server

import (
	"net/http"
	"strconv"
	"strings"
	"sync"

	"clouddeck/agent/internal/monitoring"
)

var (
	monitoringMu       sync.Mutex
	monitoringRegistry = make(map[*Server]*monitoring.Service)
)

func (s *Server) monitoringService() *monitoring.Service {
	monitoringMu.Lock()
	defer monitoringMu.Unlock()
	if svc, ok := monitoringRegistry[s]; ok {
		return svc
	}
	svc := monitoring.New(s.cfg, s.sites, s.services, s.uptimeService(), s.alerts)
	monitoringRegistry[s] = svc
	return svc
}

// startMonitoring initializes and starts the background telemetry collector.
// Coordinator wires this in New() alongside s.alerts.Start().
func (s *Server) startMonitoring() {
	s.monitoringService().Start()
}

// registerMonitoringRoutes attaches the Netdata-style monitoring endpoints to mux.
func (s *Server) registerMonitoringRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/monitoring/snapshot", s.handleMonitoringSnapshot)
	mux.HandleFunc("GET /v1/monitoring/sites", s.handleMonitoringSites)
	mux.HandleFunc("GET /v1/monitoring/services/history", s.handleMonitoringServiceHistory)
	mux.HandleFunc("POST /v1/monitoring/diagnose", s.handleMonitoringDiagnose)
	mux.HandleFunc("GET /v1/monitoring/memory-opt", s.handleGetMemoryOpt)
	mux.HandleFunc("POST /v1/monitoring/memory-opt", s.handleApplyMemoryOpt)
}

func (s *Server) handleMonitoringSnapshot(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	rangeStr := strings.TrimSpace(q.Get("range"))
	cursor := strings.TrimSpace(q.Get("cursor"))
	if cursor != "" {
		delta := s.monitoringService().SnapshotSince(r.Context(), rangeStr, cursor)
		writeJSON(w, http.StatusOK, delta)
		return
	}
	snap := s.monitoringService().Snapshot(r.Context(), rangeStr)
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleMonitoringSites(w http.ResponseWriter, r *http.Request) {
	stats := s.monitoringService().SiteStats(r.Context())
	writeJSON(w, http.StatusOK, map[string]any{"sites": stats})
}

func (s *Server) handleMonitoringServiceHistory(w http.ResponseWriter, r *http.Request) {
	limit := 100
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}
	events := s.monitoringService().GetServiceHistory(r.Context(), limit)
	writeJSON(w, http.StatusOK, map[string]any{"events": events})
}

func (s *Server) handleMonitoringDiagnose(w http.ResponseWriter, r *http.Request) {
	rangeStr := strings.TrimSpace(r.URL.Query().Get("range"))
	var body struct {
		Range string `json:"range"`
	}
	if r.Body != nil {
		_ = decodeBody(w, r, &body)
	}
	if strings.TrimSpace(body.Range) != "" {
		rangeStr = strings.TrimSpace(body.Range)
	}
	diag := s.monitoringService().Diagnose(r.Context(), rangeStr)
	writeJSON(w, http.StatusOK, diag)
}

func (s *Server) handleGetMemoryOpt(w http.ResponseWriter, r *http.Request) {
	st := s.monitoringService().GetMemoryOptStatus(r.Context())
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleApplyMemoryOpt(w http.ResponseWriter, r *http.Request) {
	var req monitoring.MemoryOptRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.monitoringService().ApplyMemoryOpt(r.Context(), req)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
