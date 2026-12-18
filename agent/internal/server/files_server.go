package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/files"
)

// registerServerFileRoutes wires the full-server filesystem endpoints (/v1/fs*).
func (s *Server) registerServerFileRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/fs", s.handleServerFileList)
	mux.HandleFunc("GET /v1/fs/content", s.handleServerFileRead)
	mux.HandleFunc("PUT /v1/fs/content", s.handleServerFileWrite)
	mux.HandleFunc("GET /v1/fs/download", s.handleServerFileDownload)
	mux.HandleFunc("POST /v1/fs/upload", s.handleServerFileUpload)
	mux.HandleFunc("POST /v1/fs/mkdir", s.handleServerFileMkdir)
	mux.HandleFunc("POST /v1/fs/rename", s.handleServerFileRename)
	mux.HandleFunc("DELETE /v1/fs", s.handleServerFileDelete)
	mux.HandleFunc("POST /v1/fs/chmod", s.handleServerFileChmod)
	mux.HandleFunc("POST /v1/fs/copy", s.handleServerFileCopy)
	mux.HandleFunc("POST /v1/fs/compress", s.handleServerFileCompress)
	mux.HandleFunc("POST /v1/fs/extract", s.handleServerFileExtract)
}

func (s *Server) handleServerFileList(w http.ResponseWriter, r *http.Request) {
	path, entries, err := s.files.ListServer(r.URL.Query().Get("path"))
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": path, "entries": entries})
}

func (s *Server) handleServerFileRead(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	if !r.URL.Query().Has("path") {
		writeError(w, requiredPath())
		return
	}
	result, err := s.files.ReadServer(p)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleServerFileWrite(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path    string `json:"path"`
		Content string `json:"content"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxFileWriteBody))
	if err := dec.Decode(&req); err != nil {
		writeError(w, apierr.BadRequest("invalid_json", fmt.Sprintf("invalid request body: %v", err)))
		return
	}
	result, err := s.files.WriteServer(req.Path, req.Content)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleServerFileDownload(w http.ResponseWriter, r *http.Request) {
	p := r.URL.Query().Get("path")
	if !r.URL.Query().Has("path") {
		writeError(w, requiredPath())
		return
	}
	dl, err := s.files.DownloadServer(p)
	if err != nil {
		writeError(w, err)
		return
	}
	f, err := os.Open(dl.Path)
	if err != nil {
		writeError(w, apierr.Internal(fmt.Sprintf("open download: %v", err)))
		return
	}
	defer f.Close()
	w.Header().Set("Content-Disposition", contentDisposition(dl.Name))
	w.Header().Set("Content-Type", "application/octet-stream")
	http.ServeContent(w, r, dl.Name, dl.ModifiedAt, f)
}

func (s *Server) handleServerFileUpload(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	target := query.Get("path")
	overwrite := query.Get("overwrite") == "true"

	mr, err := r.MultipartReader()
	if err != nil {
		writeError(w, apierr.BadRequest("invalid_multipart", fmt.Sprintf("invalid multipart body: %v", err)))
		return
	}
	uploaded := []files.UploadedFile{}
	for {
		part, err := mr.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			writeError(w, apierr.BadRequest("invalid_multipart", fmt.Sprintf("read multipart body: %v", err)))
			return
		}
		if part.FormName() != "file" {
			part.Close()
			writeError(w, apierr.BadRequest("bad_name", fmt.Sprintf("multipart field %q: expected %q", part.FormName(), "file")))
			return
		}
		up, err := s.files.UploadServer(target, part.FileName(), part, overwrite)
		part.Close()
		if err != nil {
			writeError(w, err)
			return
		}
		uploaded = append(uploaded, up)
	}
	if len(uploaded) == 0 {
		writeError(w, apierr.BadRequest("invalid_multipart", "no file parts in multipart body"))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"uploaded": uploaded})
}

func (s *Server) handleServerFileMkdir(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path string `json:"path"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	path, err := s.files.MkdirServer(req.Path)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"path": path})
}

func (s *Server) handleServerFileRename(w http.ResponseWriter, r *http.Request) {
	var req struct {
		From string `json:"from"`
		To   string `json:"to"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	from, to, err := s.files.RenameServer(req.From, req.To)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"from": from, "to": to})
}

func (s *Server) handleServerFileDelete(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	if !query.Has("path") {
		writeError(w, requiredPath())
		return
	}
	path, err := s.files.DeleteServer(query.Get("path"), query.Get("recursive") == "true")
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": path, "deleted": true})
}

func (s *Server) handleServerFileChmod(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Path      string `json:"path"`
		Mode      string `json:"mode"`
		Recursive bool   `json:"recursive"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	path, err := s.files.ChmodServer(req.Path, req.Mode, req.Recursive)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": path})
}

func (s *Server) handleServerFileCopy(w http.ResponseWriter, r *http.Request) {
	var req struct {
		From      string `json:"from"`
		To        string `json:"to"`
		Overwrite bool   `json:"overwrite"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	from, to, err := s.files.CopyServer(req.From, req.To, req.Overwrite)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"from": from, "to": to})
}

func (s *Server) handleServerFileCompress(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Paths  []string `json:"paths"`
		Format string   `json:"format"`
		Target string   `json:"target"`
		Dest   string   `json:"dest"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	target := req.Target
	if target == "" {
		target = req.Dest
	}
	out, err := s.files.CompressServer(req.Paths, target, req.Format)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": out})
}

func (s *Server) handleServerFileExtract(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Archive string `json:"archive"`
		Dest    string `json:"dest"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}
	dest, err := s.files.ExtractServer(req.Archive, req.Dest)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"path": dest})
}
