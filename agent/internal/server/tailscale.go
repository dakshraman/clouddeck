package server

import (
	"errors"
	"io"
	"net/http"

	"clouddeck/agent/internal/apierr"
)

func (s *Server) registerTailscaleRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/tunnel/tailscale/status", s.handleGetTailscaleStatus)
	mux.HandleFunc("POST /v1/tunnel/tailscale/install", s.handleInstallTailscale)
	mux.HandleFunc("POST /v1/tunnel/tailscale/up", s.handleUpTailscale)
	mux.HandleFunc("POST /v1/tunnel/tailscale/down", s.handleDownTailscale)
	mux.HandleFunc("POST /v1/tunnel/tailscale/funnel", s.handleTailscaleFunnel)
}

func (s *Server) handleGetTailscaleStatus(w http.ResponseWriter, r *http.Request) {
	status := s.getTunnelService().GetTailscaleStatus(r.Context())
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleInstallTailscale(w http.ResponseWriter, r *http.Request) {
	if err := s.getTunnelService().InstallTailscale(r.Context()); err != nil {
		writeError(w, err)
		return
	}
	status := s.getTunnelService().GetTailscaleStatus(r.Context())
	writeJSON(w, http.StatusOK, status)
}

type tailscaleUpRequest struct {
	AuthKey   string `json:"authKey"`
	Hostname  string `json:"hostname"`
	EnableSSH bool   `json:"enableSSH"`
}

func (s *Server) handleUpTailscale(w http.ResponseWriter, r *http.Request) {
	var req tailscaleUpRequest
	if r.Body != nil && r.ContentLength != 0 {
		if err := decodeBody(w, r, &req); err != nil {
			if !errors.Is(err, io.EOF) {
				writeError(w, err)
				return
			}
		}
	}

	status, err := s.getTunnelService().UpTailscale(r.Context(), req.AuthKey, req.Hostname, req.EnableSSH)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleDownTailscale(w http.ResponseWriter, r *http.Request) {
	if err := s.getTunnelService().DownTailscale(r.Context()); err != nil {
		writeError(w, err)
		return
	}
	status := s.getTunnelService().GetTailscaleStatus(r.Context())
	writeJSON(w, http.StatusOK, status)
}

type tailscaleFunnelRequest struct {
	Port   int  `json:"port"`
	Enable bool `json:"enable"`
}

func (s *Server) handleTailscaleFunnel(w http.ResponseWriter, r *http.Request) {
	var req tailscaleFunnelRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	if req.Port < 0 || req.Port > 65535 {
		writeError(w, apierr.BadRequest("invalid_port", "port must be between 1 and 65535"))
		return
	}

	status, err := s.getTunnelService().SetTailscaleFunnel(r.Context(), req.Port, req.Enable)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}
