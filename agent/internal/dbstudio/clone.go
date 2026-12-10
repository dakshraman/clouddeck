package dbstudio

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
)

const cloneTimeout = 5 * time.Minute

// CloneResult describes the outcome of a database clone operation.
type CloneResult struct {
	Engine     Engine `json:"engine"`
	Source     string `json:"source"`
	Target     string `json:"target"`
	Method     string `json:"method"`
	DurationMs int64  `json:"durationMs"`
	DryRun     bool   `json:"dryRun,omitempty"`
}

// CloneDatabase clones an existing MySQL/MariaDB or PostgreSQL database into a new target database.
func (s *Service) CloneDatabase(ctx context.Context, rawEngine, rawSource, rawTarget string) (CloneResult, error) {
	engine, err := validateEngine(rawEngine)
	if err != nil {
		return CloneResult{}, err
	}
	source, err := validateIdent("source", rawSource)
	if err != nil {
		return CloneResult{}, err
	}
	target, err := validateIdent("target", rawTarget)
	if err != nil {
		return CloneResult{}, err
	}
	if source == target {
		return CloneResult{}, apierr.BadRequest("same_database", "source and target databases must be different")
	}

	if s.cfg.DryRun {
		method := "mysqldump"
		if engine == EnginePostgres {
			method = "template"
		}
		return CloneResult{
			Engine:     engine,
			Source:     source,
			Target:     target,
			Method:     method,
			DurationMs: 0,
			DryRun:     true,
		}, nil
	}

	switch engine {
	case EngineMySQL:
		return s.cloneMySQL(ctx, source, target)
	case EnginePostgres:
		return s.clonePostgres(ctx, source, target)
	default:
		return CloneResult{}, apierr.BadRequest("invalid_engine", "engine must be 'mysql' or 'postgres'")
	}
}

func (s *Service) cloneMySQL(ctx context.Context, source, target string) (CloneResult, error) {
	mysqlBin := s.cfg.MySQLBin
	if mysqlBin == "" {
		mysqlBin = "mysql"
	}
	mysqlPath, err := exec.LookPath(mysqlBin)
	if err != nil {
		return CloneResult{}, apierr.New(http.StatusServiceUnavailable, "mysql_unavailable",
			fmt.Sprintf("mysql client %q is not installed on this server", mysqlBin))
	}

	dumpBin := s.cfg.MySQLDumpBin
	if dumpBin == "" {
		dumpBin = "mysqldump"
	}
	dumpPath, err := exec.LookPath(dumpBin)
	if err != nil {
		return CloneResult{}, apierr.New(http.StatusServiceUnavailable, "mysql_unavailable",
			fmt.Sprintf("mysqldump client %q is not installed on this server", dumpBin))
	}

	checkSQL := fmt.Sprintf(
		"SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('%s', '%s')",
		escapeSQLString(source),
		escapeSQLString(target),
	)
	checkRes, err := s.execMySQL(ctx, "information_schema", checkSQL, false)
	if err != nil {
		return CloneResult{}, err
	}
	var sourceExists, targetExists bool
	for _, row := range checkRes.Rows {
		if len(row) == 0 || row[0] == nil {
			continue
		}
		switch *row[0] {
		case source:
			sourceExists = true
		case target:
			targetExists = true
		}
	}
	if targetExists {
		return CloneResult{}, apierr.Conflict("database_exists", fmt.Sprintf("target database %q already exists", target))
	}
	if !sourceExists {
		return CloneResult{}, apierr.NotFound("database_not_found", fmt.Sprintf("source database %q not found", source))
	}

	start := time.Now()
	createSQL := "CREATE DATABASE " + quoteMySQLIdent(target)
	if _, err := s.execMySQL(ctx, "information_schema", createSQL, false); err != nil {
		return CloneResult{}, err
	}

	cloneCtx, cancel := context.WithTimeout(ctx, cloneTimeout)
	defer cancel()

	dumpArgs := []string{"--single-transaction", "--quick", "--routines", "--triggers", "--events"}
	loadArgs := []string{}
	if s.cfg.MySQLRootUser != "" {
		dumpArgs = append(dumpArgs, "-u", s.cfg.MySQLRootUser)
		loadArgs = append(loadArgs, "-u", s.cfg.MySQLRootUser)
	}
	if s.cfg.MySQLHost != "" {
		dumpArgs = append(dumpArgs, "-h", s.cfg.MySQLHost)
		loadArgs = append(loadArgs, "-h", s.cfg.MySQLHost)
	}
	if s.cfg.MySQLPort != "" {
		dumpArgs = append(dumpArgs, "-P", s.cfg.MySQLPort)
		loadArgs = append(loadArgs, "-P", s.cfg.MySQLPort)
	}
	dumpArgs = append(dumpArgs, source)
	loadArgs = append(loadArgs, "-D", target)

	dumpCmd := exec.CommandContext(cloneCtx, dumpPath, dumpArgs...)
	loadCmd := exec.CommandContext(cloneCtx, mysqlPath, loadArgs...)
	if s.cfg.MySQLRootPass != "" {
		env := append(os.Environ(), "MYSQL_PWD="+s.cfg.MySQLRootPass)
		dumpCmd.Env = env
		loadCmd.Env = env
	}

	pipe, err := dumpCmd.StdoutPipe()
	if err != nil {
		_, _ = s.execMySQL(context.Background(), "information_schema", "DROP DATABASE IF EXISTS "+quoteMySQLIdent(target), false)
		return CloneResult{}, apierr.Internal("failed to create mysqldump pipe: " + err.Error())
	}
	loadCmd.Stdin = pipe

	var dumpStderr, loadStderr bytes.Buffer
	dumpCmd.Stderr = &dumpStderr
	loadCmd.Stderr = &loadStderr

	if err := dumpCmd.Start(); err != nil {
		_, _ = s.execMySQL(context.Background(), "information_schema", "DROP DATABASE IF EXISTS "+quoteMySQLIdent(target), false)
		return CloneResult{}, apierr.Internal("failed to start mysqldump: " + err.Error())
	}
	if err := loadCmd.Start(); err != nil {
		_ = dumpCmd.Process.Kill()
		_ = dumpCmd.Wait()
		_, _ = s.execMySQL(context.Background(), "information_schema", "DROP DATABASE IF EXISTS "+quoteMySQLIdent(target), false)
		return CloneResult{}, apierr.Internal("failed to start mysql import: " + err.Error())
	}

	loadErr := loadCmd.Wait()
	dumpErr := dumpCmd.Wait()
	if loadErr != nil || dumpErr != nil {
		_, _ = s.execMySQL(context.Background(), "information_schema", "DROP DATABASE IF EXISTS "+quoteMySQLIdent(target), false)
		if errors.Is(cloneCtx.Err(), context.DeadlineExceeded) {
			return CloneResult{}, apierr.New(http.StatusInternalServerError, "mysql_error", "database clone timed out")
		}
		detail := strings.TrimSpace(loadStderr.String())
		if detail == "" {
			detail = strings.TrimSpace(dumpStderr.String())
		}
		if detail == "" {
			if dumpErr != nil {
				detail = dumpErr.Error()
			} else {
				detail = loadErr.Error()
			}
		}
		return CloneResult{}, apierr.BadRequest("clone_error", detail)
	}

	return CloneResult{
		Engine:     EngineMySQL,
		Source:     source,
		Target:     target,
		Method:     "mysqldump",
		DurationMs: time.Since(start).Milliseconds(),
	}, nil
}

func (s *Service) clonePostgres(ctx context.Context, source, target string) (CloneResult, error) {
	checkSQL := fmt.Sprintf(
		"SELECT datname FROM pg_database WHERE datname IN ('%s', '%s')",
		escapePGString(source),
		escapePGString(target),
	)
	checkRes, err := s.execPostgres(ctx, "postgres", checkSQL)
	if err != nil {
		return CloneResult{}, err
	}
	var sourceExists, targetExists bool
	for _, row := range checkRes.Rows {
		if len(row) == 0 || row[0] == nil {
			continue
		}
		switch *row[0] {
		case source:
			sourceExists = true
		case target:
			targetExists = true
		}
	}
	if targetExists {
		return CloneResult{}, apierr.Conflict("database_exists", fmt.Sprintf("target database %q already exists", target))
	}
	if !sourceExists {
		return CloneResult{}, apierr.NotFound("database_not_found", fmt.Sprintf("source database %q not found", source))
	}

	start := time.Now()
	tmplSQL := fmt.Sprintf("CREATE DATABASE %s WITH TEMPLATE %s", quotePGIdent(target), quotePGIdent(source))
	_, tmplErr := s.execPostgresWithTimeout(ctx, cloneTimeout, "postgres", tmplSQL)
	if tmplErr == nil {
		return CloneResult{
			Engine:     EnginePostgres,
			Source:     source,
			Target:     target,
			Method:     "template",
			DurationMs: time.Since(start).Milliseconds(),
		}, nil
	}

	if !isPostgresActiveConnectionsErr(tmplErr) {
		return CloneResult{}, tmplErr
	}

	// Fallback to pg_dump -> psql when active connections block WITH TEMPLATE.
	createSQL := "CREATE DATABASE " + quotePGIdent(target)
	if _, err := s.execPostgresWithTimeout(ctx, cloneTimeout, "postgres", createSQL); err != nil {
		return CloneResult{}, err
	}

	cloneCtx, cancel := context.WithTimeout(ctx, cloneTimeout)
	defer cancel()

	if err := s.streamPostgresClone(cloneCtx, source, target); err != nil {
		_, _ = s.execPostgres(context.Background(), "postgres", "DROP DATABASE IF EXISTS "+quotePGIdent(target))
		return CloneResult{}, err
	}

	return CloneResult{
		Engine:     EnginePostgres,
		Source:     source,
		Target:     target,
		Method:     "pg_dump",
		DurationMs: time.Since(start).Milliseconds(),
	}, nil
}

func (s *Service) execPostgresWithTimeout(ctx context.Context, timeout time.Duration, db, sql string) (QueryResult, error) {
	psql, err := exec.LookPath("psql")
	if err != nil {
		return QueryResult{}, apierr.New(http.StatusServiceUnavailable, "postgres_unavailable",
			"psql client is not installed on this server")
	}

	tCtx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	runArgs := []string{"-U", "postgres", "-d", db, "--csv", "-v", "ON_ERROR_STOP=1", "-c", sql}
	start := time.Now()
	stdout, stderr, runErr := runCommand(tCtx, psql, runArgs)
	if runErr != nil && strings.Contains(strings.ToLower(stderr), "peer authentication failed") {
		if runuser, lookErr := exec.LookPath("runuser"); lookErr == nil {
			ruArgs := append([]string{"-u", "postgres", "--", psql}, runArgs...)
			stdout, stderr, runErr = runCommand(tCtx, runuser, ruArgs)
		}
	}
	elapsedMs := time.Since(start).Milliseconds()

	if runErr != nil {
		if errors.Is(tCtx.Err(), context.DeadlineExceeded) {
			return QueryResult{}, apierr.New(http.StatusInternalServerError, "postgres_error", "query timed out")
		}
		detail := strings.TrimSpace(stderr)
		if detail == "" {
			detail = runErr.Error()
		}
		return QueryResult{}, apierr.BadRequest("query_error", detail)
	}

	return parsePostgresCSV(stdout, elapsedMs)
}

func (s *Service) streamPostgresClone(ctx context.Context, source, target string) error {
	pgDump, err := exec.LookPath("pg_dump")
	if err != nil {
		return apierr.New(http.StatusServiceUnavailable, "postgres_unavailable", "pg_dump is not installed on this server")
	}
	psql, err := exec.LookPath("psql")
	if err != nil {
		return apierr.New(http.StatusServiceUnavailable, "postgres_unavailable", "psql client is not installed on this server")
	}

	err = runPostgresDumpPipe(ctx, pgDump, psql, source, target, false)
	if err != nil && strings.Contains(strings.ToLower(err.Error()), "peer authentication failed") {
		if runuser, lookErr := exec.LookPath("runuser"); lookErr == nil {
			err = runPostgresDumpPipe(ctx, pgDump, psql, source, target, true, runuser)
		}
	}
	return err
}

func runPostgresDumpPipe(ctx context.Context, pgDump, psql, source, target string, useRunuser bool, runuserPath ...string) error {
	dumpArgs := []string{"-U", "postgres", "--no-owner", "--no-acl", source}
	loadArgs := []string{"-U", "postgres", "-d", target, "-v", "ON_ERROR_STOP=1"}

	var dumpCmd, loadCmd *exec.Cmd
	if useRunuser && len(runuserPath) > 0 {
		ru := runuserPath[0]
		dumpCmd = exec.CommandContext(ctx, ru, append([]string{"-u", "postgres", "--", pgDump}, dumpArgs...)...)
		loadCmd = exec.CommandContext(ctx, ru, append([]string{"-u", "postgres", "--", psql}, loadArgs...)...)
	} else {
		dumpCmd = exec.CommandContext(ctx, pgDump, dumpArgs...)
		loadCmd = exec.CommandContext(ctx, psql, loadArgs...)
	}

	pipe, err := dumpCmd.StdoutPipe()
	if err != nil {
		return apierr.Internal("failed to create pg_dump pipe: " + err.Error())
	}
	loadCmd.Stdin = pipe

	var dumpStderr, loadStderr bytes.Buffer
	dumpCmd.Stderr = &dumpStderr
	loadCmd.Stderr = &loadStderr

	if err := dumpCmd.Start(); err != nil {
		return apierr.Internal("failed to start pg_dump: " + err.Error())
	}
	if err := loadCmd.Start(); err != nil {
		_ = dumpCmd.Process.Kill()
		_ = dumpCmd.Wait()
		return apierr.Internal("failed to start psql import: " + err.Error())
	}

	loadErr := loadCmd.Wait()
	dumpErr := dumpCmd.Wait()
	if loadErr != nil || dumpErr != nil {
		if errors.Is(ctx.Err(), context.DeadlineExceeded) {
			return apierr.New(http.StatusInternalServerError, "postgres_error", "database clone timed out")
		}
		detail := strings.TrimSpace(loadStderr.String())
		if detail == "" {
			detail = strings.TrimSpace(dumpStderr.String())
		}
		if detail == "" {
			if dumpErr != nil {
				detail = dumpErr.Error()
			} else {
				detail = loadErr.Error()
			}
		}
		return apierr.BadRequest("clone_error", detail)
	}
	return nil
}

func isPostgresActiveConnectionsErr(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "being accessed by other users") ||
		strings.Contains(msg, "source database") && strings.Contains(msg, "other users")
}
