package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"clouddeck/agent/internal/alerts"
)

func TestHandleCheckAlerts(t *testing.T) {
	srv, _, _ := newTestWave1Server(t)

	req := httptest.NewRequest(http.MethodPost, "/v1/alerts/check", nil)
	rec := httptest.NewRecorder()
	srv.handleCheckAlerts(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("POST /v1/alerts/check status = %d, want 200: %s", rec.Code, rec.Body.String())
	}

	var res alerts.CheckResult
	if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
		t.Fatalf("unmarshal CheckResult: %v", err)
	}
	if res.CheckedAt.IsZero() {
		t.Errorf("expected non-zero CheckedAt")
	}
	if res.Findings == nil {
		t.Errorf("expected non-nil Findings slice")
	}
}
