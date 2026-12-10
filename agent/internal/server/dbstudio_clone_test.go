package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/dbstudio"
)

func TestHandleStudioCloneDatabase(t *testing.T) {
	srv := &Server{
		dbstudio: dbstudio.New(config.Config{DryRun: true}),
	}

	t.Run("dry_run_success", func(t *testing.T) {
		payload := `{"engine":"mysql","source":"prod_db","target":"staging_db"}`
		req := httptest.NewRequest(http.MethodPost, "/v1/databases/studio/clone", bytes.NewBufferString(payload))
		rec := httptest.NewRecorder()
		srv.handleStudioCloneDatabase(rec, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status=%d, want 200; body=%s", rec.Code, rec.Body.String())
		}
		var res dbstudio.CloneResult
		if err := json.Unmarshal(rec.Body.Bytes(), &res); err != nil {
			t.Fatalf("json.Unmarshal: %v", err)
		}
		if !res.DryRun || res.Engine != dbstudio.EngineMySQL || res.Source != "prod_db" || res.Target != "staging_db" {
			t.Fatalf("unexpected response: %+v", res)
		}
	})

	t.Run("same_database_rejected", func(t *testing.T) {
		payload := `{"engine":"postgres","source":"app","target":"app"}`
		req := httptest.NewRequest(http.MethodPost, "/v1/databases/studio/clone", bytes.NewBufferString(payload))
		rec := httptest.NewRecorder()
		srv.handleStudioCloneDatabase(rec, req)

		if rec.Code != http.StatusBadRequest {
			t.Fatalf("status=%d, want 400; body=%s", rec.Code, rec.Body.String())
		}
	})
}
