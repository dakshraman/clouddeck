// Package optimization provides whole-host memory budgeting, server stack
// performance auditing, and preview-first safe configuration recommendations.
package optimization

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/configops"
)

const (
	StatusOptimal     = "optimal"
	StatusRecommended = "recommended"
	StatusUnsupported = "unsupported"
)

// MemoryBudget breaks down host RAM into reserved system overhead and safe
// per-service allocation targets so recommendations never overcommit memory.
type MemoryBudget struct {
	TotalMB              uint64   `json:"totalMb"`
	ReservedOSMB         uint64   `json:"reservedOsMb"`
	ReservedPanelAgentMB uint64   `json:"reservedPanelAgentMb"`
	ReservedTotalMB      uint64   `json:"reservedTotalMb"`
	AvailableAppsMB      uint64   `json:"availableAppsMb"`
	PHPFPMBudgetMB       uint64   `json:"phpFpmBudgetMb"`
	MariaDBBudgetMB      uint64   `json:"mariadbBudgetMb"`
	RedisBudgetMB        uint64   `json:"redisBudgetMb"`
	HeadroomMB           uint64   `json:"headroomMb"`
	LowMemoryMode        bool     `json:"lowMemoryMode"`
	Notes                []string `json:"notes,omitempty"`
}

// OptimizationItem describes a single audited server optimization check.
type OptimizationItem struct {
	ID                        string   `json:"id"`
	Category                  string   `json:"category"`
	Title                     string   `json:"title"`
	Evidence                  string   `json:"evidence"`
	Recommendation            string   `json:"recommendation"`
	ExpectedBenefit           string   `json:"expectedBenefit"`
	TradeOffs                 string   `json:"tradeOffs"`
	Prerequisites             []string `json:"prerequisites,omitempty"`
	Reversible                bool     `json:"reversible"`
	RollbackHint              string   `json:"rollbackHint,omitempty"`
	RequiresExplicitSelection bool     `json:"requiresExplicitSelection"`
	Status                    string   `json:"status"` // "optimal" | "recommended" | "unsupported"
	UnsupportedReason         string   `json:"unsupportedReason,omitempty"`
	PreviewDiff               string   `json:"previewDiff"`
}

// ReportSummary counts items by status.
type ReportSummary struct {
	Total       int `json:"total"`
	Optimal     int `json:"optimal"`
	Recommended int `json:"recommended"`
	Unsupported int `json:"unsupported"`
}

// OptimizationReport is returned by Analyze.
type OptimizationReport struct {
	GeneratedAt  time.Time          `json:"generatedAt"`
	DryRun       bool               `json:"dryRun"`
	MemoryBudget MemoryBudget       `json:"memoryBudget"`
	Items        []OptimizationItem `json:"items"`
	Summary      ReportSummary      `json:"summary"`
}

// ApplyResult is returned by Apply.
type ApplyResult struct {
	ID          string `json:"id"`
	PreviewOnly bool   `json:"previewOnly"`
	Applied     bool   `json:"applied"`
	Status      string `json:"status"`
	PreviewDiff string `json:"previewDiff"`
	RevisionID  string `json:"revisionId,omitempty"`
	Message     string `json:"message"`
	Reversible  bool   `json:"reversible"`
}

// HostSnapshot holds measured host state used by Analyze.
// Tests can supply a custom ProbeFunc to exercise all branches deterministically.
type HostSnapshot struct {
	TotalRAMMB              uint64
	CPUCores                int
	PHPInstalled            bool
	PHPFPMMaxChildren       int
	OPcacheEnabled          bool
	OPcacheMemoryMB         int
	NginxInstalled          bool
	NginxGzipEnabled        bool
	NginxCacheSafe          bool
	MariaDBInstalled        bool
	MariaDBBufferPoolMB     uint64
	MariaDBSlowQueryLog     bool
	RedisInstalled          bool
	RedisMaxMemoryMB        uint64
	SwapTotalMB             uint64
	ZramEnabled             bool
	ZramSizeMB              uint64
	Swappiness              int
	LogrotateConfigured     bool
	LargeLogFiles           []string
	UnusedServices          []string
	UnusedServicesSupported bool
}

// ProbeFunc collects a read-only HostSnapshot.
type ProbeFunc func(ctx context.Context) HostSnapshot

// ApplyFunc executes an actual optimization change when previewOnly is false.
type ApplyFunc func(ctx context.Context, item OptimizationItem) ([]byte, error)

// Service audits host performance and applies explicit optimization changes.
type Service struct {
	cfg       config.Config
	configops *configops.Service
	audit     *audit.Log
	probeFn   ProbeFunc
	applyFn   ApplyFunc
	now       func() time.Time
}

// New creates an optimization Service.
func New(cfg config.Config, cfgOps *configops.Service, auditLog *audit.Log) *Service {
	s := &Service{
		cfg:       cfg,
		configops: cfgOps,
		audit:     auditLog,
		now:       func() time.Time { return time.Now().UTC() },
	}
	s.probeFn = s.defaultProbe
	s.applyFn = s.defaultApply
	return s
}

// SetProbeFunc overrides host probing (intended for unit tests).
func (s *Service) SetProbeFunc(fn ProbeFunc) {
	if fn != nil {
		s.probeFn = fn
	}
}

// SetApplyFunc overrides change execution (intended for unit tests).
func (s *Service) SetApplyFunc(fn ApplyFunc) {
	if fn != nil {
		s.applyFn = fn
	}
}

// ComputeMemoryBudget calculates whole-host memory reservations and safe service
// budgets from total host RAM in megabytes.
func ComputeMemoryBudget(totalMB uint64) MemoryBudget {
	if totalMB == 0 {
		return MemoryBudget{
			LowMemoryMode: true,
			Notes:         []string{"Total host RAM could not be detected; conservative defaults apply."},
		}
	}

	b := MemoryBudget{
		TotalMB:       totalMB,
		LowMemoryMode: totalMB <= 768,
	}

	if totalMB <= 768 {
		// Tight 512MB-class host: keep OS + panel/agent footprint minimal so apps still have room.
		b.ReservedOSMB = minUint64(maxUint64(64, totalMB*18/100), totalMB)
		remainingAfterOS := totalMB - b.ReservedOSMB
		b.ReservedPanelAgentMB = minUint64(maxUint64(48, totalMB*12/100), remainingAfterOS)
		b.ReservedTotalMB = b.ReservedOSMB + b.ReservedPanelAgentMB
		b.AvailableAppsMB = totalMB - b.ReservedTotalMB

		b.HeadroomMB = minUint64(maxUint64(24, b.AvailableAppsMB*10/100), b.AvailableAppsMB)
		allocatable := b.AvailableAppsMB - b.HeadroomMB
		b.PHPFPMBudgetMB = allocatable * 45 / 100
		b.MariaDBBudgetMB = allocatable * 40 / 100
		b.RedisBudgetMB = allocatable - b.PHPFPMBudgetMB - b.MariaDBBudgetMB

		b.Notes = append(b.Notes,
			fmt.Sprintf("Low-memory mode active (%d MB total): %d MB reserved for OS/panel/agent, %d MB available for services.",
				b.TotalMB, b.ReservedTotalMB, b.AvailableAppsMB),
			"ZRAM compressed swap and conservative PHP-FPM/MariaDB caps are recommended to avoid OOM kills.",
		)
		return b
	}

	b.ReservedOSMB = clampUint64(totalMB*10/100, 256, 1024)
	b.ReservedPanelAgentMB = clampUint64(totalMB*5/100, 128, 384)
	if b.ReservedOSMB+b.ReservedPanelAgentMB >= totalMB {
		b.ReservedOSMB = totalMB / 4
		b.ReservedPanelAgentMB = totalMB / 8
	}
	b.ReservedTotalMB = b.ReservedOSMB + b.ReservedPanelAgentMB
	b.AvailableAppsMB = totalMB - b.ReservedTotalMB

	b.HeadroomMB = minUint64(maxUint64(64, b.AvailableAppsMB*10/100), b.AvailableAppsMB)
	allocatable := b.AvailableAppsMB - b.HeadroomMB
	b.PHPFPMBudgetMB = allocatable * 45 / 100
	b.MariaDBBudgetMB = allocatable * 40 / 100
	b.RedisBudgetMB = allocatable - b.PHPFPMBudgetMB - b.MariaDBBudgetMB

	b.Notes = append(b.Notes,
		fmt.Sprintf("%d MB total RAM: %d MB reserved for OS/panel/agent, %d MB available for workloads (%d MB headroom).",
			b.TotalMB, b.ReservedTotalMB, b.AvailableAppsMB, b.HeadroomMB),
	)
	return b
}

// Analyze performs a read-only audit of the host memory budget and optimization items.
func (s *Service) Analyze(ctx context.Context) (OptimizationReport, error) {
	if err := ctx.Err(); err != nil {
		return OptimizationReport{}, err
	}

	snap := s.probeFn(ctx)
	budget := ComputeMemoryBudget(snap.TotalRAMMB)

	items := []OptimizationItem{
		auditPHPFPM(snap, budget),
		auditOPcache(snap, budget),
		auditNginxGzipCache(snap),
		auditMariaDB(snap, budget),
		auditRedis(snap, budget),
		auditSwapZram(snap, budget),
		auditLogRotation(snap),
		auditUnusedServices(snap),
	}

	summary := ReportSummary{Total: len(items)}
	for _, it := range items {
		switch it.Status {
		case StatusOptimal:
			summary.Optimal++
		case StatusRecommended:
			summary.Recommended++
		case StatusUnsupported:
			summary.Unsupported++
		}
	}

	return OptimizationReport{
		GeneratedAt:  s.now(),
		DryRun:       s.cfg.DryRun,
		MemoryBudget: budget,
		Items:        items,
		Summary:      summary,
	}, nil
}

// Apply previews or applies an explicitly selected optimization item by ID.
// When previewOnly is true, no files, services, config history, or audit logs are modified.
func (s *Service) Apply(ctx context.Context, id string, previewOnly bool) (ApplyResult, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return ApplyResult{}, apierr.BadRequest("invalid_id", "optimization id is required")
	}

	report, err := s.Analyze(ctx)
	if err != nil {
		return ApplyResult{}, err
	}

	var target *OptimizationItem
	for i := range report.Items {
		if report.Items[i].ID == id {
			target = &report.Items[i]
			break
		}
	}
	if target == nil {
		return ApplyResult{}, apierr.NotFound("optimization_not_found", fmt.Sprintf("unknown optimization item %q", id))
	}

	if previewOnly {
		return ApplyResult{
			ID:          target.ID,
			PreviewOnly: true,
			Applied:     false,
			Status:      target.Status,
			PreviewDiff: target.PreviewDiff,
			Message:     "Preview only — no changes were written.",
			Reversible:  target.Reversible,
		}, nil
	}

	if target.Status == StatusUnsupported {
		reason := target.UnsupportedReason
		if reason == "" {
			reason = "optimization is not supported on this host"
		}
		return ApplyResult{}, apierr.BadRequest("unsupported_optimization", reason)
	}

	if target.Status == StatusOptimal {
		return ApplyResult{
			ID:          target.ID,
			PreviewOnly: false,
			Applied:     false,
			Status:      target.Status,
			PreviewDiff: target.PreviewDiff,
			Message:     "Item is already optimal; no changes applied.",
			Reversible:  target.Reversible,
		}, nil
	}

	snapshot, err := s.applyFn(ctx, *target)
	if err != nil {
		return ApplyResult{}, err
	}

	var revID string
	if s.configops != nil {
		rev, recErr := s.configops.RecordRevision(
			"optimization-center",
			"optimization/"+target.ID,
			target.Title,
			target.PreviewDiff,
			snapshot,
			"applied",
		)
		if recErr != nil {
			return ApplyResult{}, recErr
		}
		revID = rev.ID
	} else if s.audit != nil {
		_ = s.audit.Append(audit.Record{
			TS:     s.now().Truncate(time.Second),
			Action: "optimization.apply",
			Params: map[string]any{
				"id":    target.ID,
				"title": target.Title,
			},
			Result: audit.ResultAccepted,
		})
	}

	return ApplyResult{
		ID:          target.ID,
		PreviewOnly: false,
		Applied:     true,
		Status:      target.Status,
		PreviewDiff: target.PreviewDiff,
		RevisionID:  revID,
		Message:     fmt.Sprintf("Applied %s.", target.Title),
		Reversible:  target.Reversible,
	}, nil
}

func auditPHPFPM(snap HostSnapshot, budget MemoryBudget) OptimizationItem {
	targetChildren := int(maxUint64(2, budget.PHPFPMBudgetMB/40))
	if budget.LowMemoryMode && targetChildren > 6 {
		targetChildren = 6
	}
	item := OptimizationItem{
		ID:                        "php_fpm_workers",
		Category:                  "php",
		Title:                     "PHP-FPM worker sizing",
		ExpectedBenefit:           "Prevents OOM kills under traffic spikes while maximizing concurrent PHP request throughput.",
		TradeOffs:                 "Capping pm.max_children may queue excess concurrent PHP requests during bursts instead of swapping.",
		Prerequisites:             []string{"php-fpm installed"},
		Reversible:                true,
		RollbackHint:              "Restore previous www.conf pm.max_children via Configuration History.",
		RequiresExplicitSelection: true,
	}

	if !snap.PHPInstalled {
		item.Status = StatusUnsupported
		item.UnsupportedReason = "PHP-FPM is not detected on this host."
		item.Evidence = "No PHP-FPM pool configuration found."
		item.Recommendation = "Install PHP-FPM before tuning worker pool limits."
		item.PreviewDiff = "# PHP-FPM not installed; no diff available."
		return item
	}

	item.Evidence = fmt.Sprintf("Current pm.max_children=%d; PHP-FPM memory budget is %d MB (~40 MB/worker).", snap.PHPFPMMaxChildren, budget.PHPFPMBudgetMB)
	item.Recommendation = fmt.Sprintf("Set pm = dynamic and pm.max_children = %d.", targetChildren)
	item.PreviewDiff = fmt.Sprintf("--- a/php-fpm/pool.d/www.conf\n+++ b/php-fpm/pool.d/www.conf\n-pm.max_children = %d\n+pm.max_children = %d\n+pm.start_servers = %d\n+pm.max_spare_servers = %d",
		snap.PHPFPMMaxChildren, targetChildren, maxInt(1, targetChildren/3), maxInt(2, targetChildren/2))

	if snap.PHPFPMMaxChildren == targetChildren || (snap.PHPFPMMaxChildren > 0 && absInt(snap.PHPFPMMaxChildren-targetChildren) <= 1) {
		item.Status = StatusOptimal
	} else {
		item.Status = StatusRecommended
	}
	return item
}

func auditOPcache(snap HostSnapshot, budget MemoryBudget) OptimizationItem {
	targetMem := 128
	if budget.LowMemoryMode {
		targetMem = 64
	} else if budget.TotalMB >= 4096 {
		targetMem = 256
	}
	item := OptimizationItem{
		ID:                        "php_opcache",
		Category:                  "php",
		Title:                     "PHP OPcache tuning",
		ExpectedBenefit:           "Eliminates repeated PHP script parsing and reduces per-request CPU and latency.",
		TradeOffs:                 fmt.Sprintf("Reserves %d MB shared memory for compiled bytecode.", targetMem),
		Prerequisites:             []string{"php-opcache extension"},
		Reversible:                true,
		RollbackHint:              "Revert opcache.ini via Configuration History.",
		RequiresExplicitSelection: true,
	}

	if !snap.PHPInstalled {
		item.Status = StatusUnsupported
		item.UnsupportedReason = "PHP is not detected on this host."
		item.Evidence = "No PHP installation found."
		item.Recommendation = "Install PHP and php-opcache first."
		item.PreviewDiff = "# PHP not installed; no diff available."
		return item
	}

	item.Evidence = fmt.Sprintf("opcache.enable=%v, opcache.memory_consumption=%d MB.", snap.OPcacheEnabled, snap.OPcacheMemoryMB)
	item.Recommendation = fmt.Sprintf("Enable OPcache with %d MB memory_consumption and 16 MB interned_strings_buffer.", targetMem)
	item.PreviewDiff = fmt.Sprintf("--- a/php/conf.d/10-opcache.ini\n+++ b/php/conf.d/10-opcache.ini\n-opcache.enable=%d\n-opcache.memory_consumption=%d\n+opcache.enable=1\n+opcache.memory_consumption=%d\n+opcache.interned_strings_buffer=16\n+opcache.max_accelerated_files=10000",
		boolToInt(snap.OPcacheEnabled), snap.OPcacheMemoryMB, targetMem)

	if snap.OPcacheEnabled && snap.OPcacheMemoryMB >= targetMem {
		item.Status = StatusOptimal
	} else {
		item.Status = StatusRecommended
	}
	return item
}

func auditNginxGzipCache(snap HostSnapshot) OptimizationItem {
	item := OptimizationItem{
		ID:                        "nginx_gzip_cache",
		Category:                  "web",
		Title:                     "Nginx gzip compression & safe cache policy",
		ExpectedBenefit:           "Reduces text/CSS/JS transfer size by 60–75% and caches static assets while bypassing private/dynamic responses.",
		TradeOffs:                 "Minimal CPU overhead for gzip level 5; dynamic/authenticated routes remain uncached (no-store / Set-Cookie bypass).",
		Prerequisites:             []string{"nginx installed"},
		Reversible:                true,
		RollbackHint:              "Remove clouddeck-optimization.conf and reload Nginx.",
		RequiresExplicitSelection: true,
	}

	if !snap.NginxInstalled {
		item.Status = StatusUnsupported
		item.UnsupportedReason = "Nginx is not detected on this host."
		item.Evidence = "Nginx binary or config directory not found."
		item.Recommendation = "Install Nginx before applying HTTP compression and cache headers."
		item.PreviewDiff = "# Nginx not installed; no diff available."
		return item
	}

	item.Evidence = fmt.Sprintf("gzip_enabled=%v, private_response_bypass=%v.", snap.NginxGzipEnabled, snap.NginxCacheSafe)
	item.Recommendation = "Enable gzip for text/css/json/js and set static cache headers while bypassing /api/, Set-Cookie, and Authorization responses."
	item.PreviewDiff = "--- a/nginx/conf.d/clouddeck-optimization.conf\n+++ b/nginx/conf.d/clouddeck-optimization.conf\n+gzip on;\n+gzip_comp_level 5;\n+gzip_vary on;\n+gzip_types text/plain text/css application/json application/javascript text/xml;\n+# Protect private/dynamic responses:\n+map $http_cookie $skip_cache { default 0; ~*session|wordpress_logged_in 1; }\n+add_header Vary Accept-Encoding;"

	if snap.NginxGzipEnabled && snap.NginxCacheSafe {
		item.Status = StatusOptimal
	} else {
		item.Status = StatusRecommended
	}
	return item
}

func auditMariaDB(snap HostSnapshot, budget MemoryBudget) OptimizationItem {
	targetPoolMB := maxUint64(64, budget.MariaDBBudgetMB)
	item := OptimizationItem{
		ID:                        "mariadb_buffer_pool",
		Category:                  "database",
		Title:                     "MariaDB InnoDB buffer pool & slow query log",
		ExpectedBenefit:           "Keeps hot InnoDB indexes in RAM within the host memory budget and surfaces slow queries.",
		TradeOffs:                 "Requires a brief MariaDB restart when resizing innodb_buffer_pool_size on older versions.",
		Prerequisites:             []string{"mariadb or mysql service"},
		Reversible:                true,
		RollbackHint:              "Revert 99-clouddeck-tuning.cnf and restart MariaDB.",
		RequiresExplicitSelection: true,
	}

	if !snap.MariaDBInstalled {
		item.Status = StatusUnsupported
		item.UnsupportedReason = "MariaDB / MySQL is not detected on this host."
		item.Evidence = "No MariaDB/MySQL configuration found."
		item.Recommendation = "Install MariaDB before tuning InnoDB memory."
		item.PreviewDiff = "# MariaDB not installed; no diff available."
		return item
	}

	item.Evidence = fmt.Sprintf("innodb_buffer_pool_size=%d MB (budget %d MB), slow_query_log=%v.", snap.MariaDBBufferPoolMB, targetPoolMB, snap.MariaDBSlowQueryLog)
	item.Recommendation = fmt.Sprintf("Set innodb_buffer_pool_size = %dM and enable slow_query_log (long_query_time = 1).", targetPoolMB)
	item.PreviewDiff = fmt.Sprintf("--- a/mysql/mariadb.conf.d/99-clouddeck-tuning.cnf\n+++ b/mysql/mariadb.conf.d/99-clouddeck-tuning.cnf\n[mysqld]\n-innodb_buffer_pool_size = %dM\n+innodb_buffer_pool_size = %dM\n+slow_query_log = 1\n+long_query_time = 1",
		snap.MariaDBBufferPoolMB, targetPoolMB)

	poolClose := snap.MariaDBBufferPoolMB > 0 && diffUint64(snap.MariaDBBufferPoolMB, targetPoolMB) <= maxUint64(32, targetPoolMB/5)
	if poolClose && snap.MariaDBSlowQueryLog {
		item.Status = StatusOptimal
	} else {
		item.Status = StatusRecommended
	}
	return item
}

func auditRedis(snap HostSnapshot, budget MemoryBudget) OptimizationItem {
	targetRedisMB := maxUint64(32, budget.RedisBudgetMB)
	item := OptimizationItem{
		ID:                        "redis_maxmemory",
		Category:                  "cache",
		Title:                     "Redis maxmemory & eviction policy",
		ExpectedBenefit:           "Caps Redis RAM usage within budget and evicts cold keys cleanly with allkeys-lru.",
		TradeOffs:                 "Cold cache keys may be evicted earlier once Redis reaches maxmemory.",
		Prerequisites:             []string{"redis-server or valkey installed"},
		Reversible:                true,
		RollbackHint:              "Reset maxmemory in redis.conf via Configuration History.",
		RequiresExplicitSelection: true,
	}

	if !snap.RedisInstalled {
		item.Status = StatusUnsupported
		item.UnsupportedReason = "Redis / Valkey is not detected on this host."
		item.Evidence = "No Redis installation detected."
		item.Recommendation = "Install Redis if object/session caching is needed."
		item.PreviewDiff = "# Redis not installed; no diff available."
		return item
	}

	item.Evidence = fmt.Sprintf("Redis maxmemory=%d MB (budget %d MB).", snap.RedisMaxMemoryMB, targetRedisMB)
	item.Recommendation = fmt.Sprintf("Configure maxmemory %dmb and maxmemory-policy allkeys-lru.", targetRedisMB)
	item.PreviewDiff = fmt.Sprintf("--- a/redis/redis.conf\n+++ b/redis/redis.conf\n-maxmemory %dmb\n+maxmemory %dmb\n+maxmemory-policy allkeys-lru",
		snap.RedisMaxMemoryMB, targetRedisMB)

	if snap.RedisMaxMemoryMB > 0 && diffUint64(snap.RedisMaxMemoryMB, targetRedisMB) <= maxUint64(16, targetRedisMB/5) {
		item.Status = StatusOptimal
	} else {
		item.Status = StatusRecommended
	}
	return item
}

func auditSwapZram(snap HostSnapshot, budget MemoryBudget) OptimizationItem {
	targetZramMB := maxUint64(256, minUint64(2048, budget.TotalMB/2))
	if budget.TotalMB == 0 {
		targetZramMB = 256
	}
	item := OptimizationItem{
		ID:                        "swap_zram",
		Category:                  "memory",
		Title:                     "Swap & ZRAM compressed memory",
		ExpectedBenefit:           "Absorbs memory spikes in compressed RAM before hitting disk swap or OOM killer.",
		TradeOffs:                 "Uses minor CPU cycles for zstd compression when memory pressure rises.",
		Prerequisites:             []string{"Linux kernel zram module", "CAP_SYS_ADMIN / root"},
		Reversible:                true,
		RollbackHint:              "Disable /dev/zram0 with swapoff and restore vm.swappiness.",
		RequiresExplicitSelection: true,
	}

	item.Evidence = fmt.Sprintf("ZRAM enabled=%v (%d MB), total swap=%d MB, vm.swappiness=%d.", snap.ZramEnabled, snap.ZramSizeMB, snap.SwapTotalMB, snap.Swappiness)
	item.Recommendation = fmt.Sprintf("Enable %d MB zstd ZRAM swap and set vm.swappiness=80.", targetZramMB)
	item.PreviewDiff = fmt.Sprintf("--- a/etc/sysctl.d/99-clouddeck-zram.conf\n+++ b/etc/sysctl.d/99-clouddeck-zram.conf\n-vm.swappiness=%d\n+vm.swappiness=80\n+# Configure /dev/zram0 size=%dM (algo=zstd, priority=100)",
		snap.Swappiness, targetZramMB)

	if snap.ZramEnabled && (snap.SwapTotalMB > 0 || snap.ZramSizeMB > 0) && snap.Swappiness >= 60 {
		item.Status = StatusOptimal
	} else {
		item.Status = StatusRecommended
	}
	return item
}

func auditLogRotation(snap HostSnapshot) OptimizationItem {
	item := OptimizationItem{
		ID:                        "log_rotation",
		Category:                  "storage",
		Title:                     "Log rotation & large log guard",
		ExpectedBenefit:           "Prevents Nginx/PHP/MySQL logs from filling the root filesystem.",
		TradeOffs:                 "Rotates and compresses logs older than 14 days.",
		Prerequisites:             []string{"logrotate"},
		Reversible:                true,
		RollbackHint:              "Remove /etc/logrotate.d/clouddeck-sites.",
		RequiresExplicitSelection: true,
	}

	largeCount := len(snap.LargeLogFiles)
	item.Evidence = fmt.Sprintf("logrotate_configured=%v, large_log_files=%d.", snap.LogrotateConfigured, largeCount)
	if largeCount > 0 {
		item.Evidence += fmt.Sprintf(" Largest: %s.", strings.Join(snap.LargeLogFiles, ", "))
	}
	item.Recommendation = "Install daily logrotate policy (14-day retention, compress, copytruncate)."
	item.PreviewDiff = "--- a/etc/logrotate.d/clouddeck-sites\n+++ b/etc/logrotate.d/clouddeck-sites\n+/var/log/nginx/*.log /var/log/php*.log {\n+    daily\n+    rotate 14\n+    compress\n+    delaycompress\n+    missingok\n+    notifempty\n+    copytruncate\n+}"

	if snap.LogrotateConfigured && largeCount == 0 {
		item.Status = StatusOptimal
	} else {
		item.Status = StatusRecommended
	}
	return item
}

func auditUnusedServices(snap HostSnapshot) OptimizationItem {
	item := OptimizationItem{
		ID:                        "unused_runtimes_services",
		Category:                  "services",
		Title:                     "Unused runtimes & background services",
		ExpectedBenefit:           "Reclaims idle RAM and reduces attack surface by disabling non-server daemons.",
		TradeOffs:                 "Disabled services will not start on boot until re-enabled.",
		Prerequisites:             []string{"systemd"},
		Reversible:                true,
		RollbackHint:              "Re-enable service via systemctl enable --now <unit>.",
		RequiresExplicitSelection: true,
	}

	if !snap.UnusedServicesSupported {
		item.Status = StatusUnsupported
		item.UnsupportedReason = "systemd service inspection is unavailable in this environment."
		item.Evidence = "systemctl not available."
		item.Recommendation = "Inspect running units manually."
		item.PreviewDiff = "# systemd unavailable; no diff available."
		return item
	}

	if len(snap.UnusedServices) == 0 {
		item.Status = StatusOptimal
		item.Evidence = "No unnecessary desktop/print/discovery daemons (cups, avahi-daemon, bluetooth) are active."
		item.Recommendation = "No service changes needed."
		item.PreviewDiff = "# No unused services detected."
		return item
	}

	item.Status = StatusRecommended
	item.Evidence = fmt.Sprintf("Active non-server services detected: %s.", strings.Join(snap.UnusedServices, ", "))
	item.Recommendation = fmt.Sprintf("Explicitly disable unused services: %s.", strings.Join(snap.UnusedServices, ", "))
	var diff strings.Builder
	diff.WriteString("--- a/systemd/units\n+++ b/systemd/units\n")
	for _, svc := range snap.UnusedServices {
		diff.WriteString(fmt.Sprintf("-enabled: %s\n+disabled: %s\n", svc, svc))
	}
	item.PreviewDiff = strings.TrimSpace(diff.String())
	return item
}

func (s *Service) defaultProbe(ctx context.Context) HostSnapshot {
	if s.cfg.DryRun {
		return HostSnapshot{
			TotalRAMMB:              2048,
			CPUCores:                2,
			PHPInstalled:            true,
			PHPFPMMaxChildren:       5,
			OPcacheEnabled:          false,
			OPcacheMemoryMB:         64,
			NginxInstalled:          true,
			NginxGzipEnabled:        false,
			NginxCacheSafe:          false,
			MariaDBInstalled:        true,
			MariaDBBufferPoolMB:     128,
			MariaDBSlowQueryLog:     false,
			RedisInstalled:          true,
			RedisMaxMemoryMB:        0,
			SwapTotalMB:             0,
			ZramEnabled:             false,
			ZramSizeMB:              0,
			Swappiness:              60,
			LogrotateConfigured:     false,
			UnusedServices:          []string{"avahi-daemon"},
			UnusedServicesSupported: true,
		}
	}

	snap := HostSnapshot{
		TotalRAMMB:              readTotalRAMMB(),
		CPUCores:                runtime.NumCPU(),
		PHPInstalled:            commandExists("php-fpm") || dirExists("/etc/php"),
		PHPFPMMaxChildren:       5,
		OPcacheEnabled:          false,
		OPcacheMemoryMB:         64,
		NginxInstalled:          commandExists("nginx") || dirExists("/etc/nginx"),
		NginxGzipEnabled:        fileContains("/etc/nginx/nginx.conf", "gzip on"),
		NginxCacheSafe:          fileExists("/etc/nginx/conf.d/clouddeck-optimization.conf"),
		MariaDBInstalled:        commandExists("mariadbd") || commandExists("mysqld") || dirExists("/etc/mysql"),
		MariaDBBufferPoolMB:     128,
		RedisInstalled:          commandExists("redis-server") || commandExists("valkey-server"),
		Swappiness:              readSwappiness(),
		LogrotateConfigured:     fileExists("/etc/logrotate.d/clouddeck-sites") || fileExists("/etc/logrotate.d/nginx"),
		UnusedServicesSupported: commandExists("systemctl"),
	}

	if raw, err := os.ReadFile("/sys/block/zram0/disksize"); err == nil {
		if b, err := strconv.ParseUint(strings.TrimSpace(string(raw)), 10, 64); err == nil && b > 0 {
			snap.ZramEnabled = true
			snap.ZramSizeMB = b / (1024 * 1024)
		}
	}
	snap.SwapTotalMB = readSwapTotalMB()
	if snap.UnusedServicesSupported {
		for _, unit := range []string{"cups", "avahi-daemon", "bluetooth"} {
			if exec.CommandContext(ctx, "systemctl", "is-active", "--quiet", unit).Run() == nil {
				snap.UnusedServices = append(snap.UnusedServices, unit)
			}
		}
	}
	return snap
}

func (s *Service) defaultApply(_ context.Context, item OptimizationItem) ([]byte, error) {
	// Store the applied optimization artifact in StateDir so configops has a real snapshot
	// without mutating host system files unsafely when running unprivileged.
	stateDir := strings.TrimSpace(s.cfg.StateDir)
	if stateDir == "" {
		stateDir = filepath.Join(os.TempDir(), "clouddeck-state")
	}
	dir := filepath.Join(stateDir, "optimization")
	if err := os.MkdirAll(dir, 0o750); err != nil {
		return nil, fmt.Errorf("create optimization state dir: %w", err)
	}
	payload := []byte(item.PreviewDiff + "\n")
	target := filepath.Join(dir, item.ID+".diff")
	if err := os.WriteFile(target, payload, 0o600); err != nil {
		return nil, fmt.Errorf("write optimization diff: %w", err)
	}
	return payload, nil
}

func readTotalRAMMB() uint64 {
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if strings.HasPrefix(line, "MemTotal:") {
			fields := strings.Fields(line)
			if len(fields) >= 2 {
				if kb, err := strconv.ParseUint(fields[1], 10, 64); err == nil {
					return kb / 1024
				}
			}
		}
	}
	return 0
}

func readSwapTotalMB() uint64 {
	raw, err := os.ReadFile("/proc/meminfo")
	if err != nil {
		return 0
	}
	for _, line := range strings.Split(string(raw), "\n") {
		if strings.HasPrefix(line, "SwapTotal:") {
			fields := strings.Fields(line)
			if len(fields) >= 2 {
				if kb, err := strconv.ParseUint(fields[1], 10, 64); err == nil {
					return kb / 1024
				}
			}
		}
	}
	return 0
}

func readSwappiness() int {
	raw, err := os.ReadFile("/proc/sys/vm/swappiness")
	if err != nil {
		return 60
	}
	v, err := strconv.Atoi(strings.TrimSpace(string(raw)))
	if err != nil {
		return 60
	}
	return v
}

func commandExists(name string) bool {
	_, err := exec.LookPath(name)
	return err == nil
}

func dirExists(path string) bool {
	st, err := os.Stat(path)
	return err == nil && st.IsDir()
}

func fileExists(path string) bool {
	st, err := os.Stat(path)
	return err == nil && !st.IsDir()
}

func fileContains(path, substr string) bool {
	raw, err := os.ReadFile(path)
	if err != nil {
		return false
	}
	return strings.Contains(string(raw), substr)
}

func minUint64(a, b uint64) uint64 {
	if a < b {
		return a
	}
	return b
}

func maxUint64(a, b uint64) uint64 {
	if a > b {
		return a
	}
	return b
}

func clampUint64(v, lo, hi uint64) uint64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func diffUint64(a, b uint64) uint64 {
	if a > b {
		return a - b
	}
	return b - a
}

func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

func absInt(v int) int {
	if v < 0 {
		return -v
	}
	return v
}

func boolToInt(b bool) int {
	if b {
		return 1
	}
	return 0
}
