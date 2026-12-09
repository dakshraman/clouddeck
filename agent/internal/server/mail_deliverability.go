package server

import "net/http"

// handleMailDeliverability checks MX, SPF, DKIM, DMARC, and PTR deliverability for a domain.
func (s *Server) handleMailDeliverability(w http.ResponseWriter, r *http.Request) {
	if !s.checkMail(w) {
		return
	}
	report, err := s.mail.CheckDeliverability(r.Context(), r.PathValue("domain"), s.dns)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}

// handleMailDeliverabilityFix auto-fixes missing MX, SPF, DKIM, and DMARC records in PowerDNS.
func (s *Server) handleMailDeliverabilityFix(w http.ResponseWriter, r *http.Request) {
	if !s.checkMail(w) {
		return
	}
	report, err := s.mail.AutoFixDeliverability(r.Context(), r.PathValue("domain"), s.dns)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, report)
}
