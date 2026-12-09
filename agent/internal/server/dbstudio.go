package server

import (
	"net/http"
	"strconv"
)

func (s *Server) handleStudioListTables(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	tables, err := s.dbstudio.ListTables(r.Context(), q.Get("engine"), q.Get("db"))
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tables": tables})
}

func (s *Server) handleStudioGetSchema(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	schema, err := s.dbstudio.GetTableSchema(r.Context(), q.Get("engine"), q.Get("db"), q.Get("table"), q.Get("schema"))
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, schema)
}

func (s *Server) handleStudioBrowseRows(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	limit, _ := strconv.Atoi(q.Get("limit"))
	res, err := s.dbstudio.BrowseRows(
		r.Context(),
		q.Get("engine"),
		q.Get("db"),
		q.Get("table"),
		q.Get("schema"),
		page,
		limit,
		q.Get("sort"),
		q.Get("dir"),
		q.Get("search"),
	)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleStudioExecuteQuery(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Engine string `json:"engine"`
		DB     string `json:"db"`
		SQL    string `json:"sql"`
	}
	if err := decodeBody(w, r, &body); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.dbstudio.ExecuteQuery(r.Context(), body.Engine, body.DB, body.SQL)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleStudioInsertRow(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Engine string         `json:"engine"`
		DB     string         `json:"db"`
		Table  string         `json:"table"`
		Schema string         `json:"schema"`
		Values map[string]any `json:"values"`
	}
	if err := decodeBody(w, r, &body); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.dbstudio.InsertRow(r.Context(), body.Engine, body.DB, body.Table, body.Schema, body.Values)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleStudioUpdateRow(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Engine  string         `json:"engine"`
		DB      string         `json:"db"`
		Table   string         `json:"table"`
		Schema  string         `json:"schema"`
		Where   map[string]any `json:"where"`
		Updates map[string]any `json:"updates"`
	}
	if err := decodeBody(w, r, &body); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.dbstudio.UpdateRow(r.Context(), body.Engine, body.DB, body.Table, body.Schema, body.Where, body.Updates)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleStudioDeleteRow(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Engine string         `json:"engine"`
		DB     string         `json:"db"`
		Table  string         `json:"table"`
		Schema string         `json:"schema"`
		Where  map[string]any `json:"where"`
	}
	if err := decodeBody(w, r, &body); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.dbstudio.DeleteRow(r.Context(), body.Engine, body.DB, body.Table, body.Schema, body.Where)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleStudioRedisKeys(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit, _ := strconv.Atoi(q.Get("limit"))
	keys, err := s.dbstudio.ListRedisKeys(r.Context(), q.Get("pattern"), limit)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"keys": keys})
}

func (s *Server) handleStudioRedisExec(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Command string `json:"command"`
	}
	if err := decodeBody(w, r, &body); err != nil {
		writeError(w, err)
		return
	}
	res, err := s.dbstudio.ExecRedisCommand(r.Context(), body.Command)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
