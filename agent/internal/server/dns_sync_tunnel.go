package server

import (
	"net/http"
)

func (s *Server) handleGetPanelTunnelStatus(w http.ResponseWriter, r *http.Request) {
	status := s.getTunnelService().GetPanelTunnelStatus()
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleStartPanelTunnel(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Port int `json:"port"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if err := decodeBody(w, r, &req); err != nil {
			writeError(w, err)
			return
		}
	}
	if req.Port <= 0 {
		req.Port = 2083
	}

	status, err := s.getTunnelService().StartPanelTunnel(r.Context(), req.Port)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, status)
}

func (s *Server) handleStopPanelTunnel(w http.ResponseWriter, r *http.Request) {
	if err := s.getTunnelService().StopPanelTunnel(); err != nil {
		writeError(w, err)
		return
	}
	status := s.getTunnelService().GetPanelTunnelStatus()
	writeJSON(w, http.StatusOK, status)
}
