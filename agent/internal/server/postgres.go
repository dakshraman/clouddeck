package server

import (
	"errors"
	"fmt"
	"io"
	stdlog "log"
	"net/http"
	"strings"

	"clouddeck/agent/internal/apierr"
)

// handlePostgresStatus returns PostgreSQL server health, port, and metrics.
func (s *Server) handlePostgresStatus(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}

	status := s.postgres.Status(r.Context())
	writeJSON(w, http.StatusOK, status)
}

// handlePostgresListDatabases lists all PostgreSQL databases.
func (s *Server) handlePostgresListDatabases(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}

	databases, err := s.postgres.ListDatabases(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"databases": databases,
	})
}

// handlePostgresCreateDatabase creates a new PostgreSQL database.
func (s *Server) handlePostgresCreateDatabase(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}

	var req struct {
		Name  string `json:"name"`
		Owner string `json:"owner"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}

	db, err := s.postgres.CreateDatabase(r.Context(), req.Name, req.Owner)
	if err != nil {
		writeError(w, err)
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"success":  true,
		"database": db,
	})
}

// handlePostgresDeleteDatabase drops a PostgreSQL database.
func (s *Server) handlePostgresDeleteDatabase(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}

	name := strings.TrimSpace(r.PathValue("name"))
	if name == "" {
		writeError(w, apierr.BadRequest("missing_name", "database name is required"))
		return
	}

	if err := s.postgres.DeleteDatabase(r.Context(), name); err != nil {
		writeError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"success": true,
		"name":    name,
	})
}

// handlePostgresListUsers lists all PostgreSQL roles.
func (s *Server) handlePostgresListUsers(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}

	users, err := s.postgres.ListUsers(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"users": users,
	})
}

// handlePostgresCreateUser creates a PostgreSQL role and connection URI.
func (s *Server) handlePostgresCreateUser(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}

	var req struct {
		Username  string `json:"username"`
		Password  string `json:"password"`
		Superuser bool   `json:"superuser"`
	}
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}

	user, err := s.postgres.CreateUser(r.Context(), req.Username, req.Password, req.Superuser)
	if err != nil {
		writeError(w, err)
		return
	}

	writeJSON(w, http.StatusCreated, map[string]any{
		"success": true,
		"user":    user,
	})
}

// handlePostgresDeleteUser drops a PostgreSQL role.
func (s *Server) handlePostgresDeleteUser(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}

	name := strings.TrimSpace(r.PathValue("name"))
	if name == "" {
		writeError(w, apierr.BadRequest("missing_name", "username is required"))
		return
	}

	if err := s.postgres.DeleteUser(r.Context(), name); err != nil {
		writeError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"success":  true,
		"username": name,
	})
}

// handlePostgresViewerStatus returns the PostgreSQL web viewer (Adminer) status.
func (s *Server) handlePostgresViewerStatus(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}
	writeJSON(w, http.StatusOK, s.postgres.ViewerStatus())
}

// handlePostgresViewerInstall downloads and configures Adminer for PostgreSQL.
func (s *Server) handlePostgresViewerInstall(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}
	st, err := s.postgres.InstallViewer(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

// handlePostgresInstall installs and starts PostgreSQL server natively.
func (s *Server) handlePostgresInstall(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}
	st, err := s.postgres.Install(r.Context())
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, st)
}

// handlePostgresExportDatabase streams a pg_dump SQL export of a PostgreSQL database.
func (s *Server) handlePostgresExportDatabase(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}
	name := strings.TrimSpace(r.PathValue("name"))
	if name == "" {
		writeError(w, apierr.BadRequest("missing_name", "database name is required"))
		return
	}

	ew := &exportStreamWriter{w: w, name: name}
	if err := s.postgres.ExportDatabase(r.Context(), name, ew); err != nil {
		if !ew.headerSent {
			writeError(w, err)
			return
		}
		stdlog.Printf("server: postgres export error mid-stream for %q: %v", name, err)
		return
	}
	if !ew.headerSent {
		w.Header().Set("Content-Type", "application/sql")
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s.sql"`, name))
		w.WriteHeader(http.StatusOK)
	}
}

// handlePostgresImportDatabase imports a SQL dump (raw or multipart) into a PostgreSQL database.
func (s *Server) handlePostgresImportDatabase(w http.ResponseWriter, r *http.Request) {
	if s.postgres == nil {
		writeError(w, apierr.Internal("postgres service is not initialized"))
		return
	}
	name := strings.TrimSpace(r.PathValue("name"))
	if name == "" {
		writeError(w, apierr.BadRequest("missing_name", "database name is required"))
		return
	}

	var reader io.Reader = r.Body
	defer r.Body.Close()

	contentType := r.Header.Get("Content-Type")
	if strings.HasPrefix(contentType, "multipart/form-data") {
		mr, err := r.MultipartReader()
		if err != nil {
			writeError(w, apierr.BadRequest("invalid_multipart", fmt.Sprintf("invalid multipart body: %v", err)))
			return
		}
		var filePart io.Reader
		for {
			part, err := mr.NextPart()
			if errors.Is(err, io.EOF) {
				break
			}
			if err != nil {
				writeError(w, apierr.BadRequest("invalid_multipart", fmt.Sprintf("read multipart body: %v", err)))
				return
			}
			if part.FileName() != "" || part.FormName() == "file" || part.FormName() == "dump" {
				defer part.Close()
				filePart = part
				break
			}
			part.Close()
		}
		if filePart == nil {
			writeError(w, apierr.BadRequest("invalid_multipart", "no file parts in multipart body"))
			return
		}
		reader = filePart
	}

	if err := s.postgres.ImportDatabase(r.Context(), name, reader); err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"name": name, "imported": true})
}
