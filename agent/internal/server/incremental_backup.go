package server

import (
	"net/http"
	"strings"

	"clouddeck/agent/internal/apierr"
)

// registerIncrementalBackupRoutes attaches incremental backup, verification,
// restore, and chain-aware pruning endpoints to mux.
func (s *Server) registerIncrementalBackupRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/backups/incremental", s.handleListIncrementalBackups)
	mux.HandleFunc("POST /v1/backups/incremental", s.handleCreateIncrementalBackup)
	mux.HandleFunc("POST /v1/backups/incremental/restore", s.handleRestoreIncrementalBackup)
	mux.HandleFunc("POST /v1/backups/incremental/verify", s.handleVerifyIncrementalChain)
	mux.HandleFunc("POST /v1/backups/incremental/prune", s.handlePruneIncrementalChain)
}

func (s *Server) handleListIncrementalBackups(w http.ResponseWriter, r *http.Request) {
	chains, err := s.backups.ListIncrementalChains()
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"chains": chains})
}

func (s *Server) handleCreateIncrementalBackup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		SourceDir  string `json:"sourceDir"`
		TargetName string `json:"targetName"`
		Site       string `json:"site"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}

	sourceDir := strings.TrimSpace(req.SourceDir)
	targetName := strings.TrimSpace(req.TargetName)
	if siteName := strings.TrimSpace(req.Site); siteName != "" && (sourceDir == "" || targetName == "") {
		site, err := s.sites.Get(siteName)
		if err != nil {
			writeError(w, err)
			return
		}
		if sourceDir == "" {
			sourceDir = site.Root
		}
		if targetName == "" {
			targetName = site.Domain
		}
	}

	if sourceDir == "" || targetName == "" {
		writeError(w, apierr.BadRequest("invalid_request", "sourceDir and targetName (or site) are required"))
		return
	}

	manifest, err := s.backups.CreateIncrementalBackup(r.Context(), sourceDir, targetName)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"manifest": manifest})
}

func (s *Server) handleRestoreIncrementalBackup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		BackupID  string `json:"backupId"`
		TargetDir string `json:"targetDir"`
		Site      string `json:"site"`
		DryRun    bool   `json:"dryRun"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}

	targetDir := strings.TrimSpace(req.TargetDir)
	if siteName := strings.TrimSpace(req.Site); siteName != "" && targetDir == "" {
		site, err := s.sites.Get(siteName)
		if err != nil {
			writeError(w, err)
			return
		}
		targetDir = site.Root
	}

	if strings.TrimSpace(req.BackupID) == "" || targetDir == "" {
		writeError(w, apierr.BadRequest("invalid_request", "backupId and targetDir (or site) are required"))
		return
	}

	res, err := s.backups.RestoreIncrementalChain(r.Context(), strings.TrimSpace(req.BackupID), targetDir, req.DryRun)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleVerifyIncrementalChain(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ChainID string `json:"chainId"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.backups.VerifyBackupChain(strings.TrimSpace(req.ChainID))
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handlePruneIncrementalChain(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ChainID  string `json:"chainId"`
		KeepLast int    `json:"keepLast"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.backups.PruneIncrementalChain(strings.TrimSpace(req.ChainID), req.KeepLast)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
