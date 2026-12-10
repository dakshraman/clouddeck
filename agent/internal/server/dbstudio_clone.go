package server

import (
	"net/http"
)

func (s *Server) handleStudioCloneDatabase(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Engine string `json:"engine"`
		Source string `json:"source"`
		Target string `json:"target"`
	}
	if err := decodeBody(w, r, &body); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.dbstudio.CloneDatabase(r.Context(), body.Engine, body.Source, body.Target)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
