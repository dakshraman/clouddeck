package server

import (
	"net/http"
	"strings"
	"sync"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/optimization"
)

var (
	optimizationMu       sync.Mutex
	optimizationRegistry = make(map[*Server]*optimization.Service)
)

func (s *Server) optimizationService() *optimization.Service {
	optimizationMu.Lock()
	defer optimizationMu.Unlock()
	if svc, ok := optimizationRegistry[s]; ok {
		return svc
	}
	svc := optimization.New(s.cfg, s.configopsService(), s.audit)
	optimizationRegistry[s] = svc
	return svc
}

// registerOptimizationRoutes attaches the P09 server optimization center
// endpoints to mux.
func (s *Server) registerOptimizationRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/optimization", s.handleGetOptimization)
	mux.HandleFunc("POST /v1/optimization/apply", s.handleApplyOptimization)
}

func (s *Server) handleGetOptimization(w http.ResponseWriter, r *http.Request) {
	report, err := s.optimizationService().Analyze(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}

type applyOptimizationRequest struct {
	ID          string `json:"id"`
	PreviewOnly bool   `json:"previewOnly"`
}

func (s *Server) handleApplyOptimization(w http.ResponseWriter, r *http.Request) {
	var req applyOptimizationRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	id := strings.TrimSpace(req.ID)
	if id == "" {
		writeError(w, apierr.BadRequest("invalid_id", "optimization id is required"))
		return
	}

	res, err := s.optimizationService().Apply(r.Context(), id, req.PreviewOnly)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
