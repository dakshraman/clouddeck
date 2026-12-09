package postgres

import (
	"bufio"
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
)

const pgDataFileName = "postgres_data.json"

var validIdentifierRe = regexp.MustCompile(`^[a-zA-Z0-9_]{1,63}$`)

// Status describes PostgreSQL server health and metrics.
type Status struct {
	Installed      bool   `json:"installed"`
	Running        bool   `json:"running"`
	Version        string `json:"version"`
	Port           int    `json:"port"`
	SocketPath     string `json:"socketPath,omitempty"`
	DatabasesCount int    `json:"databasesCount"`
	UsersCount     int    `json:"usersCount"`
}

// Database represents a PostgreSQL database.
type Database struct {
	Name      string    `json:"name"`
	Owner     string    `json:"owner"`
	Encoding  string    `json:"encoding"`
	Collate   string    `json:"collate"`
	SizeBytes int64     `json:"sizeBytes"`
	CreatedAt time.Time `json:"createdAt"`
}

// User represents a PostgreSQL role / user.
type User struct {
	Username      string    `json:"username"`
	Superuser     bool      `json:"superuser"`
	CanLogin      bool      `json:"canLogin"`
	ConnectionURI string    `json:"connectionUri"`
	CreatedAt     time.Time `json:"createdAt"`
}

type pgStore struct {
	Databases []Database `json:"databases"`
	Users     []User     `json:"users"`
}

// Service manages PostgreSQL databases, users, and daemon integration.
type Service struct {
	cfg   config.Config
	audit *audit.Log
	mu    sync.RWMutex
}

// New creates a PostgreSQL manager.
func New(cfg config.Config, auditLog *audit.Log) *Service {
	return &Service{
		cfg:   cfg,
		audit: auditLog,
	}
}

func (s *Service) dataPath() string {
	return filepath.Join(s.cfg.StateDir, pgDataFileName)
}

func (s *Service) readStoreUnlocked() pgStore {
	data, err := os.ReadFile(s.dataPath())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return pgStore{
				Databases: []Database{
					{Name: "postgres", Owner: "postgres", Encoding: "UTF8", Collate: "en_US.UTF-8", SizeBytes: 8388608, CreatedAt: time.Now().UTC()},
				},
				Users: []User{
					{Username: "postgres", Superuser: true, CanLogin: true, ConnectionURI: "postgres://postgres@localhost:5432/postgres", CreatedAt: time.Now().UTC()},
				},
			}
		}
		return pgStore{Databases: []Database{}, Users: []User{}}
	}
	var st pgStore
	if err := json.Unmarshal(data, &st); err != nil {
		return pgStore{Databases: []Database{}, Users: []User{}}
	}
	return st
}

func (s *Service) writeStoreUnlocked(st pgStore) error {
	data, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.dataPath() + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, s.dataPath())
}

// Status inspects PostgreSQL service state.
func (s *Service) Status(ctx context.Context) Status {
	s.mu.RLock()
	st := s.readStoreUnlocked()
	s.mu.RUnlock()

	installed := false
	running := false
	version := "16.4"

	if path, err := exec.LookPath("psql"); err == nil {
		installed = true
		out, err := exec.Command(path, "--version").Output()
		if err == nil {
			version = strings.TrimSpace(string(out))
		}
	} else if _, err := os.Stat("/etc/postgresql"); err == nil {
		installed = true
	}

	if _, err := exec.LookPath("pg_isready"); err == nil {
		cmd := exec.CommandContext(ctx, "pg_isready")
		if cmd.Run() == nil {
			running = true
		}
	}

	// In dry-run mode only, report simulated running status
	if s.cfg.DryRun {
		installed = true
		running = true
		version = "PostgreSQL 16.4 (Dry Run)"
	}

	return Status{
		Installed:      installed,
		Running:        running,
		Version:        version,
		Port:           5432,
		SocketPath:     "/var/run/postgresql",
		DatabasesCount: len(st.Databases),
		UsersCount:     len(st.Users),
	}
}

// Install installs PostgreSQL server and client natively on the host OS.
func (s *Service) Install(ctx context.Context) (Status, error) {
	if s.cfg.DryRun {
		return s.Status(ctx), nil
	}
	if st := s.Status(ctx); st.Installed {
		if !st.Running {
			_ = exec.CommandContext(ctx, "systemctl", "enable", "--now", "postgresql").Run()
		}
		return s.Status(ctx), nil
	}

	installCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()

	var script string
	if _, err := exec.LookPath("apt-get"); err == nil {
		script = "DEBIAN_FRONTEND=noninteractive apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get install -y postgresql postgresql-client && systemctl enable --now postgresql"
	} else if _, err := exec.LookPath("dnf"); err == nil {
		script = "dnf install -y postgresql-server postgresql && postgresql-setup --initdb || true && systemctl enable --now postgresql"
	} else if _, err := exec.LookPath("yum"); err == nil {
		script = "yum install -y postgresql-server postgresql && postgresql-setup initdb || true && systemctl enable --now postgresql"
	} else {
		return Status{}, apierr.Internal("no supported package manager (apt-get, dnf, yum) found to install PostgreSQL")
	}

	cmd := exec.CommandContext(installCtx, "bash", "-c", script)
	if out, err := cmd.CombinedOutput(); err != nil {
		return Status{}, apierr.Internal(fmt.Sprintf("postgresql install failed: %v (%s)", err, strings.TrimSpace(string(out))))
	}

	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			Action: "postgres.install",
			Result: audit.ResultAccepted,
		})
	}
	return s.Status(ctx), nil
}

// ListDatabases returns all managed PostgreSQL databases.
// When psql is installed and not in DryRun mode, it queries pg_database directly
// so CLI/SQL-created databases stay in sync, falling back to the store on error.
func (s *Service) ListDatabases(ctx context.Context) ([]Database, error) {
	s.mu.RLock()
	st := s.readStoreUnlocked()
	s.mu.RUnlock()

	if !s.cfg.DryRun {
		if dbs, err := s.queryDatabases(ctx, st.Databases); err == nil {
			return dbs, nil
		}
	}
	return st.Databases, nil
}

func (s *Service) queryDatabases(ctx context.Context, stored []Database) ([]Database, error) {
	psql, err := exec.LookPath("psql")
	if err != nil {
		return nil, err
	}
	query := `SELECT d.datname, pg_catalog.pg_get_userbyid(d.datdba), pg_catalog.pg_encoding_to_char(d.encoding), d.datcollate, pg_catalog.pg_database_size(d.datname) FROM pg_catalog.pg_database d WHERE NOT d.datistemplate ORDER BY d.datname;`
	stdout, _, _, runErr := runPostgresCmd(ctx, psql, "-U", "postgres", "-d", "postgres", "-t", "-A", "-F", "\t", "-c", query)
	if runErr != nil {
		return nil, runErr
	}

	storedByName := make(map[string]Database, len(stored))
	for _, d := range stored {
		storedByName[d.Name] = d
	}

	var dbs []Database
	for _, line := range strings.Split(strings.TrimSpace(stdout), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		parts := strings.Split(line, "\t")
		if len(parts) < 5 {
			continue
		}
		name := parts[0]
		sizeBytes, _ := strconv.ParseInt(parts[4], 10, 64)
		createdAt := time.Now().UTC()
		if prev, ok := storedByName[name]; ok && !prev.CreatedAt.IsZero() {
			createdAt = prev.CreatedAt
		}
		dbs = append(dbs, Database{
			Name:      name,
			Owner:     parts[1],
			Encoding:  parts[2],
			Collate:   parts[3],
			SizeBytes: sizeBytes,
			CreatedAt: createdAt,
		})
	}
	if dbs == nil {
		dbs = []Database{}
	}
	return dbs, nil
}

// CreateDatabase provisions a new PostgreSQL database.
func (s *Service) CreateDatabase(ctx context.Context, name, owner string) (Database, error) {
	name = strings.ToLower(strings.TrimSpace(name))
	owner = strings.ToLower(strings.TrimSpace(owner))

	if !validIdentifierRe.MatchString(name) {
		return Database{}, apierr.BadRequest("invalid_database_name", "database name must be 1-63 alphanumeric characters")
	}
	if owner == "" {
		owner = "postgres"
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	st := s.readStoreUnlocked()
	for _, db := range st.Databases {
		if db.Name == name {
			return Database{}, apierr.Conflict("database_exists", fmt.Sprintf("database %q already exists", name))
		}
	}

	if !s.cfg.DryRun {
		if psql, err := exec.LookPath("psql"); err == nil {
			query := fmt.Sprintf("CREATE DATABASE %s OWNER %s ENCODING 'UTF8';", name, owner)
			_ = exec.CommandContext(ctx, psql, "-U", "postgres", "-c", query).Run()
		}
	}

	db := Database{
		Name:      name,
		Owner:     owner,
		Encoding:  "UTF8",
		Collate:   "en_US.UTF-8",
		SizeBytes: 8388608,
		CreatedAt: time.Now().UTC(),
	}

	st.Databases = append(st.Databases, db)
	if err := s.writeStoreUnlocked(st); err != nil {
		return Database{}, apierr.Internal("failed to save database record: " + err.Error())
	}

	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			Action: "postgres.database.create",
			Params: map[string]any{"name": name, "owner": owner},
			Result: audit.ResultAccepted,
		})
	}
	return db, nil
}

// DeleteDatabase drops a PostgreSQL database.
func (s *Service) DeleteDatabase(ctx context.Context, name string) error {
	name = strings.ToLower(strings.TrimSpace(name))
	if name == "" {
		return apierr.BadRequest("missing_name", "database name is required")
	}
	if name == "postgres" || name == "template0" || name == "template1" {
		return apierr.BadRequest("protected_database", "cannot delete system database: "+name)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	st := s.readStoreUnlocked()
	found := false
	filtered := make([]Database, 0, len(st.Databases))
	for _, db := range st.Databases {
		if db.Name == name {
			found = true
			continue
		}
		filtered = append(filtered, db)
	}

	if !found {
		return apierr.NotFound("database_not_found", fmt.Sprintf("database %q not found", name))
	}

	if !s.cfg.DryRun {
		if psql, err := exec.LookPath("psql"); err == nil {
			query := fmt.Sprintf("DROP DATABASE IF EXISTS %s;", name)
			_ = exec.CommandContext(ctx, psql, "-U", "postgres", "-c", query).Run()
		}
	}

	st.Databases = filtered
	if err := s.writeStoreUnlocked(st); err != nil {
		return apierr.Internal("failed to update databases: " + err.Error())
	}

	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			Action: "postgres.database.delete",
			Params: map[string]any{"name": name},
			Result: audit.ResultAccepted,
		})
	}
	return nil
}

// ListUsers returns all PostgreSQL roles and their connection strings.
// When psql is installed and not in DryRun mode, it queries pg_roles directly
// so CLI/SQL-created roles stay in sync, falling back to the store on error.
func (s *Service) ListUsers(ctx context.Context) ([]User, error) {
	s.mu.RLock()
	st := s.readStoreUnlocked()
	s.mu.RUnlock()

	if !s.cfg.DryRun {
		if users, err := s.queryUsers(ctx, st.Users); err == nil {
			return users, nil
		}
	}
	return st.Users, nil
}

func (s *Service) queryUsers(ctx context.Context, stored []User) ([]User, error) {
	psql, err := exec.LookPath("psql")
	if err != nil {
		return nil, err
	}
	query := `SELECT rolname, rolsuper, rolcanlogin FROM pg_catalog.pg_roles WHERE rolname !~ '^pg_' ORDER BY rolname;`
	stdout, _, _, runErr := runPostgresCmd(ctx, psql, "-U", "postgres", "-d", "postgres", "-t", "-A", "-F", "\t", "-c", query)
	if runErr != nil {
		return nil, runErr
	}

	storedByName := make(map[string]User, len(stored))
	for _, u := range stored {
		storedByName[u.Username] = u
	}

	var users []User
	for _, line := range strings.Split(strings.TrimSpace(stdout), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		parts := strings.Split(line, "\t")
		if len(parts) < 3 {
			continue
		}
		username := parts[0]
		superuser := parts[1] == "t" || parts[1] == "true"
		canLogin := parts[2] == "t" || parts[2] == "true"

		connURI := fmt.Sprintf("postgres://%s@localhost:5432/%s", url.QueryEscape(username), url.QueryEscape(username))
		createdAt := time.Now().UTC()
		if prev, ok := storedByName[username]; ok {
			if prev.ConnectionURI != "" {
				connURI = prev.ConnectionURI
			}
			if !prev.CreatedAt.IsZero() {
				createdAt = prev.CreatedAt
			}
		}
		users = append(users, User{
			Username:      username,
			Superuser:     superuser,
			CanLogin:      canLogin,
			ConnectionURI: connURI,
			CreatedAt:     createdAt,
		})
	}
	if users == nil {
		users = []User{}
	}
	return users, nil
}

// CreateUser creates a PostgreSQL role and returns connection URI.
func (s *Service) CreateUser(ctx context.Context, username, password string, superuser bool) (User, error) {
	username = strings.ToLower(strings.TrimSpace(username))
	password = strings.TrimSpace(password)

	if !validIdentifierRe.MatchString(username) {
		return User{}, apierr.BadRequest("invalid_username", "username must be 1-63 alphanumeric characters")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	st := s.readStoreUnlocked()
	for _, u := range st.Users {
		if u.Username == username {
			return User{}, apierr.Conflict("user_exists", fmt.Sprintf("user %q already exists", username))
		}
	}

	if !s.cfg.DryRun {
		if psql, err := exec.LookPath("psql"); err == nil {
			roleType := "NOSUPERUSER"
			if superuser {
				roleType = "SUPERUSER"
			}
			query := fmt.Sprintf("CREATE ROLE %s WITH LOGIN PASSWORD '%s' %s;", username, strings.ReplaceAll(password, "'", "''"), roleType)
			_ = exec.CommandContext(ctx, psql, "-U", "postgres", "-c", query).Run()
		}
	}

	encodedUser := url.QueryEscape(username)
	encodedPass := url.QueryEscape(password)
	connURI := fmt.Sprintf("postgres://%s@localhost:5432/%s", encodedUser, encodedUser)
	if password != "" {
		connURI = fmt.Sprintf("postgres://%s:%s@localhost:5432/%s", encodedUser, encodedPass, encodedUser)
	}

	u := User{
		Username:      username,
		Superuser:     superuser,
		CanLogin:      true,
		ConnectionURI: connURI,
		CreatedAt:     time.Now().UTC(),
	}

	st.Users = append(st.Users, u)
	if err := s.writeStoreUnlocked(st); err != nil {
		return User{}, apierr.Internal("failed to save user: " + err.Error())
	}

	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			Action: "postgres.user.create",
			Params: map[string]any{"username": username, "superuser": superuser},
			Result: audit.ResultAccepted,
		})
	}
	return u, nil
}

// DeleteUser drops a PostgreSQL role.
func (s *Service) DeleteUser(ctx context.Context, username string) error {
	username = strings.ToLower(strings.TrimSpace(username))
	if username == "" {
		return apierr.BadRequest("missing_username", "username is required")
	}
	if username == "postgres" {
		return apierr.BadRequest("protected_user", "cannot delete superuser 'postgres'")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	st := s.readStoreUnlocked()
	found := false
	filtered := make([]User, 0, len(st.Users))
	for _, u := range st.Users {
		if u.Username == username {
			found = true
			continue
		}
		filtered = append(filtered, u)
	}

	if !found {
		return apierr.NotFound("user_not_found", fmt.Sprintf("user %q not found", username))
	}

	if !s.cfg.DryRun {
		if psql, err := exec.LookPath("psql"); err == nil {
			query := fmt.Sprintf("DROP ROLE IF EXISTS %s;", username)
			_ = exec.CommandContext(ctx, psql, "-U", "postgres", "-c", query).Run()
		}
	}

	st.Users = filtered
	if err := s.writeStoreUnlocked(st); err != nil {
		return apierr.Internal("failed to update users: " + err.Error())
	}

	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			Action: "postgres.user.delete",
			Params: map[string]any{"username": username},
			Result: audit.ResultAccepted,
		})
	}
	return nil
}

// ExportDatabase streams a SQL dump of the named PostgreSQL database to w using pg_dump.
func (s *Service) ExportDatabase(ctx context.Context, name string, w io.Writer) error {
	name = strings.ToLower(strings.TrimSpace(name))
	if !validIdentifierRe.MatchString(name) {
		return apierr.BadRequest("invalid_database_name", "database name must be 1-63 alphanumeric characters")
	}
	if s.cfg.DryRun {
		_, err := fmt.Fprintf(w, "-- Dry-run pg_dump for database %s\n", name)
		return err
	}

	pgDump, err := exec.LookPath("pg_dump")
	if err != nil {
		return apierr.New(http.StatusServiceUnavailable, "postgres_unavailable", "pg_dump is not installed on this server")
	}

	args := []string{"-U", "postgres", "--no-owner", "--no-acl", name}
	wt := &writeTracker{w: w}
	var stderr bytes.Buffer

	cmd := exec.CommandContext(ctx, pgDump, args...)
	cmd.Stdout = wt
	cmd.Stderr = &stderr
	runErr := cmd.Run()

	if runErr != nil && !wt.written && strings.Contains(strings.ToLower(stderr.String()), "peer authentication failed") {
		if runuser, lookErr := exec.LookPath("runuser"); lookErr == nil {
			stderr.Reset()
			ruArgs := append([]string{"-u", "postgres", "--", pgDump}, args...)
			cmd = exec.CommandContext(ctx, runuser, ruArgs...)
			cmd.Stdout = wt
			cmd.Stderr = &stderr
			runErr = cmd.Run()
		}
	}

	if runErr != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			if errors.Is(ctxErr, context.DeadlineExceeded) {
				return apierr.Internal("pg_dump timed out")
			}
			return apierr.Internal("pg_dump canceled")
		}
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = runErr.Error()
		}
		if strings.Contains(strings.ToLower(detail), "does not exist") {
			return apierr.NotFound("database_not_found", fmt.Sprintf("database %q not found", name))
		}
		return apierr.Internal("pg_dump failed: " + detail)
	}
	return nil
}

// ImportDatabase restores SQL (optionally gzip-compressed) from sqlReader into the named PostgreSQL database using psql.
func (s *Service) ImportDatabase(ctx context.Context, name string, sqlReader io.Reader) error {
	name = strings.ToLower(strings.TrimSpace(name))
	if !validIdentifierRe.MatchString(name) {
		return apierr.BadRequest("invalid_database_name", "database name must be 1-63 alphanumeric characters")
	}
	if sqlReader == nil {
		return apierr.BadRequest("empty_body", "SQL input is required")
	}

	br := bufio.NewReader(sqlReader)
	var reader io.Reader = br
	if magic, err := br.Peek(2); err == nil && len(magic) == 2 && magic[0] == 0x1f && magic[1] == 0x8b {
		gz, err := gzip.NewReader(br)
		if err != nil {
			return apierr.BadRequest("invalid_gzip", fmt.Sprintf("invalid gzip header: %v", err))
		}
		defer gz.Close()
		reader = gz
	}

	if s.cfg.DryRun {
		_, err := io.Copy(io.Discard, reader)
		return err
	}

	psql, err := exec.LookPath("psql")
	if err != nil {
		return apierr.New(http.StatusServiceUnavailable, "postgres_unavailable", "psql is not installed on this server")
	}

	// Probe connection first so we know whether runuser -u postgres is needed before consuming sqlReader.
	_, probeStderr, usedRunuser, probeErr := runPostgresCmd(ctx, psql, "-U", "postgres", "-d", name, "-t", "-A", "-c", "SELECT 1;")
	if probeErr != nil {
		detail := strings.TrimSpace(probeStderr)
		if detail == "" {
			detail = probeErr.Error()
		}
		if strings.Contains(strings.ToLower(detail), "does not exist") {
			return apierr.NotFound("database_not_found", fmt.Sprintf("database %q not found", name))
		}
		return apierr.Internal("postgres connection failed: " + detail)
	}

	args := []string{"-U", "postgres", "-d", name, "-v", "ON_ERROR_STOP=1"}
	var cmd *exec.Cmd
	if usedRunuser {
		runuser, lookErr := exec.LookPath("runuser")
		if lookErr != nil {
			return apierr.Internal("runuser is required for postgres peer authentication")
		}
		cmd = exec.CommandContext(ctx, runuser, append([]string{"-u", "postgres", "--", psql}, args...)...)
	} else {
		cmd = exec.CommandContext(ctx, psql, args...)
	}

	var stderr bytes.Buffer
	cmd.Stdin = reader
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			if errors.Is(ctxErr, context.DeadlineExceeded) {
				return apierr.Internal("psql import timed out")
			}
			return apierr.Internal("psql import canceled")
		}
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = err.Error()
		}
		return apierr.BadRequest("import_error", detail)
	}

	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			Action: "postgres.database.import",
			Params: map[string]any{"name": name},
			Result: audit.ResultAccepted,
		})
	}
	return nil
}

type writeTracker struct {
	w       io.Writer
	written bool
}

func (wt *writeTracker) Write(p []byte) (int, error) {
	if len(p) > 0 {
		wt.written = true
	}
	return wt.w.Write(p)
}

func runPostgresCmd(ctx context.Context, bin string, args ...string) (string, string, bool, error) {
	cmd := exec.CommandContext(ctx, bin, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	err := cmd.Run()
	if err != nil && strings.Contains(strings.ToLower(stderr.String()), "peer authentication failed") {
		if runuser, lookErr := exec.LookPath("runuser"); lookErr == nil {
			stdout.Reset()
			stderr.Reset()
			ruArgs := append([]string{"-u", "postgres", "--", bin}, args...)
			ruCmd := exec.CommandContext(ctx, runuser, ruArgs...)
			ruCmd.Stdout = &stdout
			ruCmd.Stderr = &stderr
			err = ruCmd.Run()
			return stdout.String(), stderr.String(), true, err
		}
	}
	return stdout.String(), stderr.String(), false, err
}
