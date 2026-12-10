package server

import (
	"net/http"
	"strconv"

	"clouddeck/agent/internal/envvault"
	"clouddeck/agent/internal/workers"
)

func (s *Server) workersMgr() *workers.Manager {
	return workers.New(s.cfg, s.audit)
}

func (s *Server) envVault() *envvault.Service {
	var lookup envvault.SiteLookup
	if s.sites != nil {
		lookup = s.sites
	}
	return envvault.New(s.cfg, lookup, s.audit)
}

func (s *Server) handleListSiteWorkers(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	list, err := s.workersMgr().List(r.Context(), domain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"workers": nonNilSlice(list)})
}

func (s *Server) handleCreateSiteWorker(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	var req workers.CreateRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	worker, err := s.workersMgr().Create(r.Context(), domain, req)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"worker": worker})
}

func (s *Server) handleActionSiteWorker(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	name := r.PathValue("name")
	action := r.PathValue("action")
	if action == "" && r.Body != nil && r.ContentLength > 0 {
		var body struct {
			Action string `json:"action"`
		}
		if err := decodeBody(w, r, &body); err != nil {
			writeError(w, err)
			return
		}
		action = body.Action
	}
	worker, err := s.workersMgr().Action(r.Context(), domain, name, action)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"worker": worker})
}

func (s *Server) handleDeleteSiteWorker(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	name := r.PathValue("name")
	if err := s.workersMgr().Delete(r.Context(), domain, name); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": true, "name": name})
}

func (s *Server) handleSiteWorkerLogs(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	name := r.PathValue("name")
	lines := 100
	if rawLines := r.URL.Query().Get("lines"); rawLines != "" {
		if n, err := strconv.Atoi(rawLines); err == nil && n > 0 {
			lines = n
		}
	}
	out, err := s.workersMgr().Logs(r.Context(), domain, name, lines)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"lines": nonNilSlice(out)})
}

func (s *Server) handleGetSiteEnv(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	data, err := s.envVault().GetEnv(domain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, data)
}

func (s *Server) handleSaveSiteEnv(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	var req struct {
		Raw            *string          `json:"raw,omitempty"`
		Entries        []envvault.Entry `json:"entries,omitempty"`
		ReloadServices bool             `json:"reloadServices,omitempty"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	data, err := s.envVault().SaveEnv(r.Context(), domain, envvault.SaveInput{
		Raw:     req.Raw,
		Entries: req.Entries,
	}, req.ReloadServices)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, data)
}

func (s *Server) handleListSiteEnvHistory(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	revs, err := s.envVault().ListHistory(domain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"revisions": nonNilSlice(revs)})
}

func (s *Server) handleRollbackSiteEnv(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	var req struct {
		RevisionID    string `json:"revisionId"`
		RevisionIDAlt string `json:"revision_id"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	revID := req.RevisionID
	if revID == "" {
		revID = req.RevisionIDAlt
	}
	data, err := s.envVault().Rollback(r.Context(), domain, revID)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, data)
}
