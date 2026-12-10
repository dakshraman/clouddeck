package server

import (
	"net/http"
	"strconv"

	"clouddeck/agent/internal/audit"
)

// handleListAuditLogs returns recent audit log records filtered by optional
// action prefix/substring and text query.
func (s *Server) handleListAuditLogs(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit := 100
	if raw := q.Get("limit"); raw != "" {
		if l, err := strconv.Atoi(raw); err == nil && l > 0 {
			limit = l
		}
	}

	if s.audit == nil {
		writeJSON(w, http.StatusOK, map[string]any{"records": []audit.Record{}})
		return
	}

	records, err := s.audit.ReadRecent(limit, q.Get("action"), q.Get("q"))
	if err != nil {
		writeError(w, err)
		return
	}
	if records == nil {
		records = []audit.Record{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"records": records})
}
