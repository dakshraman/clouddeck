package server

import (
	"net/http"
	"strings"

	"clouddeck/agent/internal/workers"
)

// registerAppLimitsRoutes attaches the P10 per-application resource limits
// endpoints to mux.
func (s *Server) registerAppLimitsRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/sites/{domain}/limits", s.handleGetAppLimits)
	mux.HandleFunc("PUT /v1/sites/{domain}/limits", s.handlePutAppLimits)
	mux.HandleFunc("DELETE /v1/sites/{domain}/limits", s.handleDeleteAppLimits)
}

func (s *Server) handleGetAppLimits(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	limits, err := s.workersMgr().GetLimits(domain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, limits)
}

func (s *Server) handlePutAppLimits(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	var req struct {
		workers.LimitsRequest
		Preview bool `json:"preview"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}

	isPreview := req.Preview || strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("preview")), "true")
	if isPreview {
		preview, err := s.workersMgr().PreviewLimits(domain, req.LimitsRequest)
		if err != nil {
			writeError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, preview)
		return
	}

	limits, err := s.workersMgr().ApplyLimits(r.Context(), domain, req.LimitsRequest)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, limits)
}

func (s *Server) handleDeleteAppLimits(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	limits, err := s.workersMgr().RollbackLimits(r.Context(), domain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, limits)
}
