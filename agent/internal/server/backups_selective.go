package server

import (
	"net/http"
)

func (s *Server) handleInspectBackupArchive(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	entries, err := s.backups.InspectArchive(id)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id":      id,
		"entries": entries,
	})
}

func (s *Server) handleRestoreBackupSelective(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Mode string `json:"mode"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	task, err := s.backups.RestoreSelective(r.Context(), r.PathValue("id"), req.Mode)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"taskId": task.ID})
}
