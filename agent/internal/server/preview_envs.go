package server

import (
	"net/http"

	"clouddeck/agent/internal/preview"
)

func (s *Server) previewService() *preview.Service {
	return preview.New(s.cfg, s.sites, s.git, s.audit)
}

func (s *Server) handleListSitePreviews(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	previews, err := s.previewService().List(domain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"previews": nonNilSlice(previews),
	})
}

func (s *Server) handleCreateSitePreview(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	var req struct {
		Branch        string `json:"branch"`
		PreviewDomain string `json:"previewDomain"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	item, err := s.previewService().Create(r.Context(), domain, req.Branch, req.PreviewDomain)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, item)
}

func (s *Server) handleDeleteSitePreview(w http.ResponseWriter, r *http.Request) {
	domain := r.PathValue("domain")
	slug := r.PathValue("slug")
	if err := s.previewService().Delete(r.Context(), domain, slug); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"status": "deleted",
		"domain": domain,
		"slug":   slug,
	})
}
