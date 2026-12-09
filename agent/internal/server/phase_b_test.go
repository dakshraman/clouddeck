package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/fleet"
	"clouddeck/agent/internal/sites"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/tasks"
)

func newTestPhaseBServer(t *testing.T) (*Server, http.Handler, string) {
	t.Helper()
	dir := t.TempDir()

	st, err := store.Open(filepath.Join(dir, "store.db"))
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}

	auditLog, err := audit.Open(dir)
	if err != nil {
		t.Fatalf("audit.Open: %v", err)
	}

	cfg := config.Config{
		StateDir:      dir,
		NginxSitesDir: filepath.Join(dir, "nginx"),
		Webroot:       filepath.Join(dir, "www"),
		LogDir:        filepath.Join(dir, "logs"),
		DryRun:        true,
		AuthToken:     "phase-b-token",
	}

	eng := tasks.New(st, context.Background())
	t.Cleanup(eng.Wait)

	siteSvc := sites.New(st, eng, auditLog, cfg)
	fleetSvc := fleet.New(cfg, auditLog)

	s := &Server{
		cfg:   cfg,
		sites: siteSvc,
		fleet: fleetSvc,
		audit: auditLog,
	}

	mux := http.NewServeMux()

	// Fleet
	mux.HandleFunc("GET /v1/fleet/nodes", s.handleListFleetNodes)
	mux.HandleFunc("GET /api/fleet/nodes", s.handleListFleetNodes)
	mux.HandleFunc("POST /v1/fleet/nodes", s.handleRegisterFleetNode)
	mux.HandleFunc("POST /api/fleet/nodes", s.handleRegisterFleetNode)
	mux.HandleFunc("GET /v1/fleet/nodes/{id}", s.handleGetFleetNode)
	mux.HandleFunc("GET /api/fleet/nodes/{id}", s.handleGetFleetNode)
	mux.HandleFunc("PUT /v1/fleet/nodes/{id}", s.handleUpdateFleetNode)
	mux.HandleFunc("PUT /api/fleet/nodes/{id}", s.handleUpdateFleetNode)
	mux.HandleFunc("DELETE /v1/fleet/nodes/{id}", s.handleDeleteFleetNode)
	mux.HandleFunc("DELETE /api/fleet/nodes/{id}", s.handleDeleteFleetNode)
	mux.HandleFunc("POST /v1/fleet/nodes/{id}/ping", s.handlePingFleetNode)
	mux.HandleFunc("POST /api/fleet/nodes/{id}/ping", s.handlePingFleetNode)
	mux.HandleFunc("GET /v1/fleet/overview", s.handleGetFleetOverview)
	mux.HandleFunc("GET /api/fleet/overview", s.handleGetFleetOverview)

	return s, s.authenticated(mux), dir
}

func TestPhaseBFleetLifecycle(t *testing.T) {
	_, handler, _ := newTestPhaseBServer(t)

	// 1. List initial nodes: GET /v1/fleet/nodes
	req := httptest.NewRequest(http.MethodGet, "/v1/fleet/nodes", nil)
	req.Header.Set("X-CloudDeck-Agent-Token", "phase-b-token")
	rec := httptest.NewRecorder()
	handler.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 OK, got %d: %s", rec.Code, rec.Body.String())
	}
	var nodesRes struct {
		Nodes []fleet.FleetNode `json:"nodes"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &nodesRes); err != nil {
		t.Fatalf("unmarshal nodes: %v", err)
	}
	if len(nodesRes.Nodes) != 1 {
		t.Fatalf("expected 1 primary node, got %d", len(nodesRes.Nodes))
	}

	// 2. Register node: POST /api/fleet/nodes
	regBody := `{"name":"Worker Alpha","host":"10.0.0.12","port":8080,"token":"tok123","tags":["worker","compute"]}`
	regReq := httptest.NewRequest(http.MethodPost, "/api/fleet/nodes", bytes.NewBufferString(regBody))
	regReq.Header.Set("X-CloudDeck-Agent-Token", "phase-b-token")
	regReq.Header.Set("Content-Type", "application/json")
	regRec := httptest.NewRecorder()
	handler.ServeHTTP(regRec, regReq)

	if regRec.Code != http.StatusOK {
		t.Fatalf("register failed: %d: %s", regRec.Code, regRec.Body.String())
	}
	var createdNode fleet.FleetNode
	if err := json.Unmarshal(regRec.Body.Bytes(), &createdNode); err != nil {
		t.Fatalf("unmarshal registered node: %v", err)
	}
	if createdNode.Name != "Worker Alpha" {
		t.Fatalf("expected Worker Alpha, got %s", createdNode.Name)
	}

	// 3. Ping node: POST /v1/fleet/nodes/{id}/ping
	pingReq := httptest.NewRequest(http.MethodPost, "/v1/fleet/nodes/"+createdNode.ID+"/ping", nil)
	pingReq.Header.Set("X-CloudDeck-Agent-Token", "phase-b-token")
	pingRec := httptest.NewRecorder()
	handler.ServeHTTP(pingRec, pingReq)

	if pingRec.Code != http.StatusOK {
		t.Fatalf("ping failed: %d: %s", pingRec.Code, pingRec.Body.String())
	}

	// 4. Fleet overview: GET /api/fleet/overview
	overReq := httptest.NewRequest(http.MethodGet, "/api/fleet/overview", nil)
	overReq.Header.Set("X-CloudDeck-Agent-Token", "phase-b-token")
	overRec := httptest.NewRecorder()
	handler.ServeHTTP(overRec, overReq)

	if overRec.Code != http.StatusOK {
		t.Fatalf("overview failed: %d: %s", overRec.Code, overRec.Body.String())
	}
	var overview fleet.FleetOverview
	if err := json.Unmarshal(overRec.Body.Bytes(), &overview); err != nil {
		t.Fatalf("unmarshal overview: %v", err)
	}
	if overview.TotalNodes != 2 {
		t.Fatalf("expected 2 total nodes in overview, got %d", overview.TotalNodes)
	}

	// 5. Delete worker: DELETE /v1/fleet/nodes/{id}
	delReq := httptest.NewRequest(http.MethodDelete, "/v1/fleet/nodes/"+createdNode.ID, nil)
	delReq.Header.Set("X-CloudDeck-Agent-Token", "phase-b-token")
	delRec := httptest.NewRecorder()
	handler.ServeHTTP(delRec, delReq)

	if delRec.Code != http.StatusOK {
		t.Fatalf("delete failed: %d: %s", delRec.Code, delRec.Body.String())
	}
}
