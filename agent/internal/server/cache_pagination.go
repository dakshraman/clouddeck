package server

import (
	"context"
	"encoding/base64"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/cache"
	"clouddeck/agent/internal/services"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/systeminfo"
)

const (
	// DefaultPageLimit is applied when a paginated request omits limit or passes <= 0.
	DefaultPageLimit = 50
	// MaxPageLimit caps the maximum number of items returned in a single page.
	MaxPageLimit = 200

	cursorPrefix = "v1:"

	dashboardCacheTTL      = 5 * time.Second
	dashboardCacheStaleTTL = 60 * time.Second
	dashboardCacheMaxKeys  = 32
)

// Page is a bounded cursor-paginated slice response.
type Page[T any] struct {
	Items      []T    `json:"items"`
	NextCursor string `json:"nextCursor,omitempty"`
	HasMore    bool   `json:"hasMore"`
	Total      int    `json:"total"`
	Limit      int    `json:"limit"`
}

// PaginateSlice returns a bounded page of items starting at the opaque cursor,
// enforcing DefaultPageLimit and MaxPageLimit with no gaps or duplicates.
func PaginateSlice[T any](items []T, cursor string, limit int) (Page[T], error) {
	if limit <= 0 {
		limit = DefaultPageLimit
	}
	if limit > MaxPageLimit {
		limit = MaxPageLimit
	}

	offset, err := decodeCursor(cursor)
	if err != nil {
		return Page[T]{}, apierr.BadRequest("invalid_cursor", err.Error())
	}

	total := len(items)
	if offset >= total {
		return Page[T]{
			Items:   []T{},
			HasMore: false,
			Total:   total,
			Limit:   limit,
		}, nil
	}

	end := offset + limit
	if end > total {
		end = total
	}
	hasMore := end < total
	var nextCursor string
	if hasMore {
		nextCursor = encodeCursor(end)
	}

	pageItems := make([]T, end-offset)
	copy(pageItems, items[offset:end])

	return Page[T]{
		Items:      pageItems,
		NextCursor: nextCursor,
		HasMore:    hasMore,
		Total:      total,
		Limit:      limit,
	}, nil
}

func encodeCursor(offset int) string {
	return base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf("%s%d", cursorPrefix, offset)))
}

func decodeCursor(cursor string) (int, error) {
	cursor = strings.TrimSpace(cursor)
	if cursor == "" {
		return 0, nil
	}
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return 0, fmt.Errorf("malformed cursor")
	}
	s := string(raw)
	if !strings.HasPrefix(s, cursorPrefix) {
		return 0, fmt.Errorf("unsupported cursor format")
	}
	offset, err := strconv.Atoi(strings.TrimPrefix(s, cursorPrefix))
	if err != nil || offset < 0 {
		return 0, fmt.Errorf("invalid cursor offset")
	}
	return offset, nil
}

func parsePaginationParams(r *http.Request) (cursor string, limit int) {
	q := r.URL.Query()
	cursor = strings.TrimSpace(q.Get("cursor"))
	if raw := strings.TrimSpace(q.Get("limit")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			limit = parsed
		}
	}
	return cursor, limit
}

// SiteCounts summarizes site states without transferring full site objects.
type SiteCounts struct {
	Total        int `json:"total"`
	Active       int `json:"active"`
	Provisioning int `json:"provisioning"`
	Error        int `json:"error"`
}

// TaskCounts summarizes task states without transferring task logs.
type TaskCounts struct {
	Total     int `json:"total"`
	Pending   int `json:"pending"`
	Running   int `json:"running"`
	Succeeded int `json:"succeeded"`
	Failed    int `json:"failed"`
}

// ServiceCounts summarizes probed web-stack service states.
type ServiceCounts struct {
	Total   int `json:"total"`
	Running int `json:"running"`
	Stopped int `json:"stopped"`
	Unknown int `json:"unknown"`
}

// DashboardSummary is the lightweight startup payload for GET /v1/dashboard/summary.
type DashboardSummary struct {
	System      systeminfo.System `json:"system"`
	Sites       SiteCounts        `json:"sites"`
	Tasks       TaskCounts        `json:"tasks"`
	Services    ServiceCounts     `json:"services"`
	Cache       cache.Meta        `json:"cache"`
	GeneratedAt string            `json:"generatedAt"`
}

type serverReadCaches struct {
	system   *cache.TTLCache[string, systeminfo.System]
	services *cache.TTLCache[string, []services.Status]
}

var (
	readCacheMu       sync.Mutex
	readCacheRegistry = make(map[*Server]*serverReadCaches)
)

func (s *Server) readCaches() *serverReadCaches {
	readCacheMu.Lock()
	defer readCacheMu.Unlock()
	if rc, ok := readCacheRegistry[s]; ok {
		return rc
	}
	rc := &serverReadCaches{
		system: cache.New[string, systeminfo.System](
			dashboardCacheMaxKeys,
			dashboardCacheTTL,
			cache.WithStaleTTL[string, systeminfo.System](dashboardCacheStaleTTL),
		),
		services: cache.New[string, []services.Status](
			dashboardCacheMaxKeys,
			dashboardCacheTTL,
			cache.WithStaleTTL[string, []services.Status](dashboardCacheStaleTTL),
		),
	}
	readCacheRegistry[s] = rc
	return rc
}

// registerCachePaginationRoutes attaches the P02 dashboard summary endpoint.
// Coordinator wires this in New() inside server.go.
func (s *Server) registerCachePaginationRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /v1/dashboard/summary", s.handleDashboardSummary)
}

// invalidateServicesCache clears cached service probes after a service mutation.
func (s *Server) invalidateServicesCache() {
	s.readCaches().services.InvalidatePrefix("services:")
}

func (s *Server) handleDashboardSummary(w http.ResponseWriter, r *http.Request) {
	rc := s.readCaches()
	sys, sysMeta, err := rc.system.GetOrLoad(r.Context(), "system:info", func(ctx context.Context) (systeminfo.System, error) {
		info := systeminfo.Collect()
		info.DryRun = s.cfg.DryRun
		info.AgentVersion = Version
		info.AgentTime = time.Now().UTC().Format(time.RFC3339)
		return info, nil
	})
	if err != nil {
		writeError(w, err)
		return
	}

	var siteCounts SiteCounts
	if s.sites != nil {
		siteList := s.sites.List()
		siteCounts.Total = len(siteList)
		for _, st := range siteList {
			switch st.Status {
			case store.SiteActive:
				siteCounts.Active++
			case store.SiteProvisioning:
				siteCounts.Provisioning++
			case store.SiteError:
				siteCounts.Error++
			}
		}
	}

	var taskCounts TaskCounts
	if s.eng != nil {
		taskList := s.eng.List()
		taskCounts.Total = len(taskList)
		for _, t := range taskList {
			switch t.Status {
			case store.TaskPending:
				taskCounts.Pending++
			case store.TaskRunning:
				taskCounts.Running++
			case store.TaskSucceeded:
				taskCounts.Succeeded++
			case store.TaskFailed:
				taskCounts.Failed++
			}
		}
	}

	var svcCounts ServiceCounts
	if s.services != nil {
		svcList, _, svcErr := rc.services.GetOrLoad(r.Context(), "services:list", func(ctx context.Context) ([]services.Status, error) {
			return s.services.List(ctx), nil
		})
		if svcErr == nil {
			svcCounts.Total = len(svcList)
			for _, svc := range svcList {
				switch svc.State {
				case services.StateRunning:
					svcCounts.Running++
				case services.StateStopped:
					svcCounts.Stopped++
				default:
					svcCounts.Unknown++
				}
			}
		}
	}

	writeJSON(w, http.StatusOK, DashboardSummary{
		System:      sys,
		Sites:       siteCounts,
		Tasks:       taskCounts,
		Services:    svcCounts,
		Cache:       sysMeta,
		GeneratedAt: time.Now().UTC().Format(time.RFC3339),
	})
}
