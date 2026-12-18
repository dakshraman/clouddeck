package server

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/backup"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/tasks"
)

var (
	taskCenterMu       sync.Mutex
	taskCenterRegistry = make(map[*Server]*tasks.BulkManager)
)

func (s *Server) taskCenterManager() *tasks.BulkManager {
	taskCenterMu.Lock()
	defer taskCenterMu.Unlock()
	if mgr, ok := taskCenterRegistry[s]; ok {
		return mgr
	}
	mgr := tasks.NewBulkManager()
	if s.eng != nil {
		mgr.RegisterTaskLogSource(s.eng.Get)
	}
	taskCenterRegistry[s] = mgr
	return mgr
}

// registerTaskCenterRoutes attaches the P13 task center bulk action and
// bounded log streaming endpoints to mux.
func (s *Server) registerTaskCenterRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/tasks/bulk", s.handleListBulkJobs)
	mux.HandleFunc("POST /v1/tasks/bulk", s.handleRunBulkJob)
	mux.HandleFunc("POST /v1/tasks/bulk/{id}/retry", s.handleRetryBulkJob)
	mux.HandleFunc("GET /v1/tasks/{id}/logs", s.handleStreamTaskLogs)
}

type bulkJobHTTPRequest struct {
	Action         string   `json:"action"`
	Domains        []string `json:"domains"`
	Concurrency    int      `json:"concurrency"`
	AllowedDomains []string `json:"allowedDomains,omitempty"`
}

func (s *Server) handleListBulkJobs(w http.ResponseWriter, r *http.Request) {
	jobs := s.taskCenterManager().ListBulkJobs()
	writeJSON(w, http.StatusOK, map[string]any{
		"jobs": jobs,
	})
}

func (s *Server) handleRunBulkJob(w http.ResponseWriter, r *http.Request) {
	var req bulkJobHTTPRequest
	if err := decodeBody(w, r, &req); err != nil {
		writeError(w, err)
		return
	}

	allowed := s.resolveBulkAllowedDomains(r, req.AllowedDomains)
	handler := s.bulkActionHandler(strings.TrimSpace(req.Action))

	result, err := s.taskCenterManager().RunBulkJob(
		r.Context(),
		tasks.BulkJobRequest{
			Action:      req.Action,
			Domains:     req.Domains,
			Concurrency: req.Concurrency,
		},
		allowed,
		handler,
	)
	if err != nil {
		if errors.Is(err, tasks.ErrInvalidBulkRequest) {
			writeError(w, apierr.BadRequest("invalid_bulk_request", err.Error()))
			return
		}
		writeError(w, err)
		return
	}

	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			TS:     store.Now(),
			Action: "tasks.bulk.run",
			Params: map[string]any{
				"jobId":     result.JobID,
				"action":    result.Action,
				"total":     result.Total,
				"succeeded": result.Succeeded,
				"failed":    result.Failed,
				"rejected":  result.Rejected,
			},
			Result: audit.ResultAccepted,
		})
	}

	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleRetryBulkJob(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, apierr.BadRequest("invalid_id", "bulk job id is required"))
		return
	}

	result, err := s.taskCenterManager().RetryFailed(r.Context(), id)
	if err != nil {
		if errors.Is(err, tasks.ErrBulkJobNotFound) {
			writeError(w, apierr.NotFound("bulk_job_not_found", err.Error()))
			return
		}
		writeError(w, err)
		return
	}

	if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			TS:     store.Now(),
			Action: "tasks.bulk.retry",
			Params: map[string]any{
				"jobId":     result.JobID,
				"action":    result.Action,
				"succeeded": result.Succeeded,
				"failed":    result.Failed,
			},
			Result: audit.ResultAccepted,
		})
	}

	writeJSON(w, http.StatusOK, result)
}

func (s *Server) handleStreamTaskLogs(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if id == "" {
		writeError(w, apierr.BadRequest("invalid_id", "task id is required"))
		return
	}

	offset := 0
	if raw := strings.TrimSpace(r.URL.Query().Get("offset")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 0 {
			writeError(w, apierr.BadRequest("invalid_offset", "offset must be a non-negative integer"))
			return
		}
		offset = parsed
	}

	slice, err := s.taskCenterManager().StreamTaskLogsSince(id, offset)
	if err != nil {
		if errors.Is(err, tasks.ErrTaskLogsNotFound) {
			writeError(w, apierr.NotFound("task_not_found", err.Error()))
			return
		}
		writeError(w, err)
		return
	}

	writeJSON(w, http.StatusOK, slice)
}

func (s *Server) resolveBulkAllowedDomains(r *http.Request, explicit []string) []string {
	if explicit != nil {
		return explicit
	}
	if username := strings.TrimSpace(r.Header.Get("X-CloudDeck-User")); username != "" && s.rbac != nil {
		if users, err := s.rbac.ListUsers(); err == nil {
			for _, u := range users {
				if strings.EqualFold(u.Username, username) {
					if u.Role == "admin" {
						return []string{"*"}
					}
					return u.Domains
				}
			}
		}
	}
	if s.eng != nil && s.eng.Store() != nil {
		sites := s.eng.Store().ListSites()
		if len(sites) > 0 {
			domains := make([]string, 0, len(sites))
			for _, site := range sites {
				domains = append(domains, site.Domain)
			}
			return domains
		}
	}
	if s.cfg.DryRun {
		return []string{"*"}
	}
	return nil
}

func (s *Server) bulkActionHandler(action string) tasks.BulkActionHandler {
	return func(ctx context.Context, domain string) error {
		switch action {
		case tasks.BulkActionSSLRenew:
			if s.ssl == nil {
				if s.cfg.DryRun {
					return nil
				}
				return errors.New("ssl service is not configured")
			}
			_, err := s.ssl.Issue(domain, "")
			return err
		case tasks.BulkActionCachePurge:
			if s.caching == nil {
				if s.cfg.DryRun {
					return nil
				}
				return errors.New("caching service is not configured")
			}
			return s.caching.Flush(ctx)
		case tasks.BulkActionBackup:
			if s.backups == nil {
				if s.cfg.DryRun {
					return nil
				}
				return errors.New("backup service is not configured")
			}
			_, err := s.backups.Create(ctx, backup.CreateRequest{
				Kind: "site",
				Site: domain,
			})
			return err
		case tasks.BulkActionGitDeploy:
			if s.git == nil {
				if s.cfg.DryRun {
					return nil
				}
				return errors.New("git service is not configured")
			}
			_, err := s.git.Deploy(ctx, domain, "bulk")
			return err
		default:
			return errors.New("unsupported bulk action")
		}
	}
}
