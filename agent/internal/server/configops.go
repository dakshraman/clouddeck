package server

import (
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/configops"
)

var (
	configopsMu       sync.Mutex
	configopsRegistry = make(map[*Server]*configops.Service)
)

func (s *Server) configopsService() *configops.Service {
	configopsMu.Lock()
	defer configopsMu.Unlock()
	if svc, ok := configopsRegistry[s]; ok {
		return svc
	}
	svc := configops.New(s.cfg, s.audit)
	configopsRegistry[s] = svc
	return svc
}

// registerConfigOpsRoutes attaches the P08 maintenance window and configuration
// history endpoints to mux.
func (s *Server) registerConfigOpsRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/maintenance", s.handleListMaintenance)
	mux.HandleFunc("POST /v1/maintenance", s.handleStartMaintenance)
	mux.HandleFunc("DELETE /v1/maintenance", s.handleCancelMaintenance)
	mux.HandleFunc("GET /v1/config-history", s.handleListConfigHistory)
	mux.HandleFunc("POST /v1/config-history/{id}/rollback", s.handleRollbackConfigHistory)
}

func (s *Server) handleListMaintenance(w http.ResponseWriter, r *http.Request) {
	includeAll := strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("all")), "true")
	svc := s.configopsService()

	active, err := svc.ActiveMaintenance()
	if err != nil {
		writeError(w, err)
		return
	}

	windows := active
	if includeAll {
		windows, err = svc.ListMaintenance()
		if err != nil {
			writeError(w, err)
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"windows":     windows,
		"activeCount": len(active),
	})
}

type startMaintenanceRequest struct {
	Scope           string `json:"scope"`
	Reason          string `json:"reason"`
	DurationMinutes int    `json:"durationMinutes"`
	DurationSeconds int    `json:"durationSeconds"`
	SuppressAlerts  *bool  `json:"suppressAlerts"`
	CreatedBy       string `json:"createdBy"`
}

func (s *Server) handleStartMaintenance(w http.ResponseWriter, r *http.Request) {
	var req startMaintenanceRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}

	var dur time.Duration
	if req.DurationSeconds > 0 {
		dur = time.Duration(req.DurationSeconds) * time.Second
	} else if req.DurationMinutes > 0 {
		dur = time.Duration(req.DurationMinutes) * time.Minute
	} else {
		dur = 30 * time.Minute
	}

	suppress := true
	if req.SuppressAlerts != nil {
		suppress = *req.SuppressAlerts
	}

	win, err := s.configopsService().StartMaintenance(req.Scope, req.Reason, dur, suppress, req.CreatedBy)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, win)
}

func (s *Server) handleCancelMaintenance(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	if id == "" && r.Body != nil {
		var body struct {
			ID string `json:"id"`
		}
		if err := decodeBody(w, r, &body); err == nil {
			id = strings.TrimSpace(body.ID)
		}
	}
	if id == "" {
		writeError(w, apierr.BadRequest("invalid_id", "maintenance window id is required"))
		return
	}

	win, err := s.configopsService().CancelMaintenance(id)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, win)
}

func (s *Server) handleListConfigHistory(w http.ResponseWriter, r *http.Request) {
	limit := 50
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			limit = parsed
		}
	}
	revs, err := s.configopsService().ListRevisions(limit)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"revisions": revs})
}

func (s *Server) handleRollbackConfigHistory(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, apierr.BadRequest("invalid_id", "revision id is required"))
		return
	}

	previewOnly := strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("preview")), "true")
	if !previewOnly && r.Body != nil {
		var body struct {
			Preview bool `json:"preview"`
		}
		if err := decodeBody(w, r, &body); err == nil && body.Preview {
			previewOnly = true
		}
	}

	if previewOnly {
		preview, err := s.configopsService().PreviewRollback(id)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, preview)
		return
	}

	res, err := s.configopsService().Rollback(r.Context(), id)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
