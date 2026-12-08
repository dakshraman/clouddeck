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
