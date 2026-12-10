package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"clouddeck/agent/internal/audit"
)

func TestHandleListAuditLogs(t *testing.T) {
	log, err := audit.Open(t.TempDir())
	if err != nil {
		t.Fatalf("audit.Open: %v", err)
	}

	base := time.Date(2026, 2, 1, 10, 0, 0, 0, time.UTC)
	if err := log.Append(audit.Record{
		TS:     base,
		Action: "site.create",
		Params: map[string]any{"domain": "one.example.com"},
		Result: audit.ResultAccepted,
	}); err != nil {
		t.Fatalf("Append: %v", err)
	}
	if err := log.Append(audit.Record{
		TS:     base.Add(time.Minute),
		Action: "firewall.rule.add",
		Params: map[string]any{"port": 443},
		Result: audit.ResultAccepted,
	}); err != nil {
		t.Fatalf("Append: %v", err)
	}

	s := &Server{audit: log}
	req := httptest.NewRequest(http.MethodGet, "/v1/audit?limit=10&action=firewall&q=443", nil)
	rec := httptest.NewRecorder()
	s.handleListAuditLogs(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", rec.Code, http.StatusOK, rec.Body.String())
	}

	var payload struct {
		Records []audit.Record `json:"records"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode response: %v", err)
	}
	if len(payload.Records) != 1 {
		t.Fatalf("len(records) = %d, want 1", len(payload.Records))
	}
	if payload.Records[0].Action != "firewall.rule.add" {
		t.Fatalf("action = %q, want %q", payload.Records[0].Action, "firewall.rule.add")
	}
}
