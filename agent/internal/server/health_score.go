package server

import (
	"net/http"
	"strings"

	"clouddeck/agent/internal/alerts"
	"clouddeck/agent/internal/apierr"
)

// registerHealthScoreRoutes attaches the P11 health score and auto-recovery endpoints to mux.
func (s *Server) registerHealthScoreRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/health-score", s.handleGetHealthScore)
	mux.HandleFunc("PUT /v1/health-score/recovery", s.handleUpdateRecoveryPolicy)
}

func (s *Server) handleGetHealthScore(w http.ResponseWriter, r *http.Request) {
	if s.alerts == nil {
		writeError(w, apierr.Internal("alerts service is not initialized"))
		return
	}

	maintenanceActive := false
	if windows, err := s.configopsService().ActiveMaintenance(); err == nil {
		for _, win := range windows {
			if win.Active && win.SuppressAlerts {
				maintenanceActive = true
				break
			}
		}
	}

	report := s.alerts.ComputeHealthScore(r.Context(), maintenanceActive)
	writeJSON(w, http.StatusOK, report)
}

func (s *Server) handleUpdateRecoveryPolicy(w http.ResponseWriter, r *http.Request) {
	if s.alerts == nil {
		writeError(w, apierr.Internal("alerts service is not initialized"))
		return
	}

	var req alerts.RecoveryPolicyUpdate
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	req.Service = strings.TrimSpace(req.Service)
	if req.Service == "" {
		writeError(w, apierr.BadRequest("invalid_service", "service name is required"))
		return
	}

	policy, err := s.alerts.UpdateRecoveryPolicy(r.Context(), req)
	if err != nil {
		writeError(w, apierr.BadRequest("invalid_recovery_policy", err.Error()))
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"policy":   policy,
		"policies": s.alerts.GetRecoveryPolicies(),
	})
}
