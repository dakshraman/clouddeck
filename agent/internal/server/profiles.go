package server

import (
	"net/http"
	"sync"

	"clouddeck/agent/internal/profiles"
)

var (
	profilesMu       sync.Mutex
	profilesRegistry = make(map[*Server]*profiles.Service)
)

func (s *Server) profilesService() *profiles.Service {
	profilesMu.Lock()
	defer profilesMu.Unlock()
	if svc, ok := profilesRegistry[s]; ok {
		return svc
	}
	svc := profiles.New(s.cfg)
	profilesRegistry[s] = svc
	return svc
}

// registerProfileRoutes attaches the performance profile endpoints to mux.
func (s *Server) registerProfileRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/profiles", s.handleGetProfiles)
	mux.HandleFunc("PUT /v1/profiles", s.handleUpdateProfiles)
	mux.HandleFunc("POST /v1/profiles/reset", s.handleResetProfiles)
}

func (s *Server) handleGetProfiles(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.profilesService().State())
}

func (s *Server) handleUpdateProfiles(w http.ResponseWriter, r *http.Request) {
	var req profiles.UpdateRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	st, err := s.profilesService().Update(req)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleResetProfiles(w http.ResponseWriter, r *http.Request) {
	st, err := s.profilesService().Reset()
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}
