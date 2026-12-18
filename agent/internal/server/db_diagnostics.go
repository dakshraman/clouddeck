package server

import (
	"net/http"
	"strconv"
	"strings"
)

// registerDBDiagnosticsRoutes attaches database query diagnostic endpoints to mux.
func (s *Server) registerDBDiagnosticsRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/databases/slow-queries", s.handleSlowQueries)
}

func (s *Server) handleSlowQueries(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	engine := strings.TrimSpace(q.Get("engine"))
	db := strings.TrimSpace(q.Get("db"))
	window := strings.TrimSpace(q.Get("window"))

	limit := 0
	if rawLimit := strings.TrimSpace(q.Get("limit")); rawLimit != "" {
		if parsed, err := strconv.Atoi(rawLimit); err == nil {
			limit = parsed
		}
	}

	report, err := s.dbstudio.SlowQueries(r.Context(), engine, db, window, limit)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}
