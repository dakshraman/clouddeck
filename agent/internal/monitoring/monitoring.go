// Package monitoring provides a lightweight Netdata-style system telemetry
// collector, multi-resolution historical ring buffer, per-site resource
// aggregation, service lifecycle history, and heuristic AI diagnostics.
package monitoring

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"clouddeck/agent/internal/alerts"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/services"
	"clouddeck/agent/internal/sites"
	"clouddeck/agent/internal/uptime"
)

// TimeRange represents a supported historical telemetry window.
type TimeRange string

const (
	Range1h  TimeRange = "1h"
	Range6h  TimeRange = "6h"
	Range24h TimeRange = "24h"
	Range7d  TimeRange = "7d"
	Range30d TimeRange = "30d"

	defaultSampleInterval = 10 * time.Second
	maxHighResPoints      = 360 // 1h at 10s
	maxMediumResPoints    = 576 // 24h at 2.5m
	maxLongResPoints      = 720 // 30d at 1h
	maxServiceEvents      = 200
)

// ParseTimeRange normalizes a user-supplied range string, defaulting to 1h.
func ParseTimeRange(raw string) TimeRange {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "6h":
		return Range6h
	case "24h":
		return Range24h
	case "7d":
		return Range7d
	case "30d":
		return Range30d
	default:
		return Range1h
	}
}

func rangeDuration(r TimeRange) time.Duration {
	switch r {
	case Range6h:
		return 6 * time.Hour
	case Range24h:
		return 24 * time.Hour
	case Range7d:
		return 7 * 24 * time.Hour
	case Range30d:
		return 30 * 24 * time.Hour
	default:
		return time.Hour
	}
}

// MetricPoint is one downsampled or high-resolution time-series sample.
type MetricPoint struct {
	Timestamp    time.Time `json:"timestamp"`
	CPUPercent   float64   `json:"cpuPercent"`
	MemPercent   float64   `json:"memPercent"`
	SwapPercent  float64   `json:"swapPercent"`
	NetRxBps     float64   `json:"netRxBps"`
	NetTxBps     float64   `json:"netTxBps"`
	DiskReadBps  float64   `json:"diskReadBps"`
	DiskWriteBps float64   `json:"diskWriteBps"`
	Load1        float64   `json:"load1"`
	GPUPercent   float64   `json:"gpuPercent,omitempty"`
}

// CPUCoreStat reports utilization for a single logical CPU core.
type CPUCoreStat struct {
	Core         int     `json:"core"`
	UsagePercent float64 `json:"usagePercent"`
}

// CPUStats holds aggregate and per-core CPU utilization plus load averages.
type CPUStats struct {
	Cores         int           `json:"cores"`
	UsagePercent  float64       `json:"usagePercent"`
	UserPercent   float64       `json:"userPercent"`
	SystemPercent float64       `json:"systemPercent"`
	IOWaitPercent float64       `json:"iowaitPercent"`
	Load1         float64       `json:"load1"`
	Load5         float64       `json:"load5"`
	Load15        float64       `json:"load15"`
	PerCore       []CPUCoreStat `json:"perCore"`
}

// MemoryBreakdown reports physical and swap memory usage in bytes.
type MemoryBreakdown struct {
	TotalBytes     uint64 `json:"totalBytes"`
	UsedBytes      uint64 `json:"usedBytes"`
	FreeBytes      uint64 `json:"freeBytes"`
	AvailableBytes uint64 `json:"availableBytes"`
	BuffersBytes   uint64 `json:"buffersBytes"`
	CachedBytes    uint64 `json:"cachedBytes"`
	SwapTotalBytes uint64 `json:"swapTotalBytes"`
	SwapUsedBytes  uint64 `json:"swapUsedBytes"`
}

// NetworkInterfaceStat reports throughput and packet rates for one NIC.
type NetworkInterfaceStat struct {
	Name            string  `json:"name"`
	RxBps           float64 `json:"rxBps"`
	TxBps           float64 `json:"txBps"`
	RxTotalBytes    uint64  `json:"rxTotalBytes"`
	TxTotalBytes    uint64  `json:"txTotalBytes"`
	RxPacketsPerSec float64 `json:"rxPacketsPerSec"`
	TxPacketsPerSec float64 `json:"txPacketsPerSec"`
}

// NetworkStats aggregates network throughput across non-loopback interfaces.
type NetworkStats struct {
	TotalRxBps float64                `json:"totalRxBps"`
	TotalTxBps float64                `json:"totalTxBps"`
	Interfaces []NetworkInterfaceStat `json:"interfaces"`
}

// DiskIOStat reports I/O throughput, IOPS, and latency for a single block device.
type DiskIOStat struct {
	Device    string  `json:"device"`
	ReadBps   float64 `json:"readBps"`
	WriteBps  float64 `json:"writeBps"`
	ReadIOPS  float64 `json:"readIops"`
	WriteIOPS float64 `json:"writeIops"`
	LatencyMs float64 `json:"latencyMs"`
}

// DiskIOStats aggregates disk I/O across block devices.
type DiskIOStats struct {
	TotalReadBps  float64      `json:"totalReadBps"`
	TotalWriteBps float64      `json:"totalWriteBps"`
	TotalIOPS     float64      `json:"totalIops"`
	AvgLatencyMs  float64      `json:"avgLatencyMs"`
	Devices       []DiskIOStat `json:"devices"`
}

// HardwareSensor represents a thermal zone or disk health reading.
type HardwareSensor struct {
	Name   string  `json:"name"`
	Type   string  `json:"type"` // "temperature" | "disk_health"
	Value  float64 `json:"value"`
	Unit   string  `json:"unit"`   // "°C" | "%"
	Status string  `json:"status"` // "ok" | "warning" | "critical"
}

// GPUStat reports utilization, VRAM, and temperature for one GPU device.
type GPUStat struct {
	Index            int     `json:"index"`
	Name             string  `json:"name"`
	Vendor           string  `json:"vendor"`
	UtilPercent      float64 `json:"utilPercent"`
	MemoryUsedBytes  uint64  `json:"memoryUsedBytes"`
	MemoryTotalBytes uint64  `json:"memoryTotalBytes"`
	TempCelsius      float64 `json:"tempCelsius"`
}

// Snapshot is the complete real-time + historical telemetry payload.
type Snapshot struct {
	Range         TimeRange        `json:"range"`
	CollectedAt   time.Time        `json:"collectedAt"`
	Hostname      string           `json:"hostname"`
	OS            string           `json:"os"`
	Kernel        string           `json:"kernel"`
	UptimeSeconds uint64           `json:"uptimeSeconds"`
	CPU           CPUStats         `json:"cpu"`
	Memory        MemoryBreakdown  `json:"memory"`
	Network       NetworkStats     `json:"network"`
	DiskIO        DiskIOStats      `json:"diskIo"`
	GPUs          []GPUStat        `json:"gpus"`
	Hardware      []HardwareSensor `json:"hardware"`
	History       []MetricPoint    `json:"history"`
}

// SiteResourceStat summarizes resource consumption and HTTP health for one site.
type SiteResourceStat struct {
	Domain        string     `json:"domain"`
	Status        string     `json:"status"`
	CPUPercent    float64    `json:"cpuPercent"`
	MemoryBytes   uint64     `json:"memoryBytes"`
	DiskBytes     uint64     `json:"diskBytes"`
	UptimePercent float64    `json:"uptimePercent"`
	AvgResponseMs float64    `json:"avgResponseMs"`
	HTTPErrors    int        `json:"httpErrors"`
	LastCheckedAt *time.Time `json:"lastCheckedAt,omitempty"`
}

// ServiceHistoryEvent records a managed service lifecycle transition.
type ServiceHistoryEvent struct {
	ID              string    `json:"id"`
	Service         string    `json:"service"`
	Event           string    `json:"event"` // "crash" | "restart" | "stop" | "start" | "repair"
	Detail          string    `json:"detail"`
	DowntimeSeconds int64     `json:"downtimeSeconds"`
	Timestamp       time.Time `json:"timestamp"`
}

// DiagnosisFinding describes a specific anomaly detected during diagnostics.
type DiagnosisFinding struct {
	Title  string `json:"title"`
	Detail string `json:"detail"`
	Metric string `json:"metric"`
}

// Diagnosis is the structured output of AI/heuristic root-cause diagnostics.
type Diagnosis struct {
	Severity        string             `json:"severity"` // "healthy" | "warning" | "critical"
	Summary         string             `json:"summary"`
	Findings        []DiagnosisFinding `json:"findings"`
	Recommendations []string           `json:"recommendations"`
	GeneratedAt     time.Time          `json:"generatedAt"`
}

type persistedHistory struct {
	HighRes        []MetricPoint         `json:"highRes"`
	MediumRes      []MetricPoint         `json:"mediumRes"`
	LongRes        []MetricPoint         `json:"longRes"`
	ServiceHistory []ServiceHistoryEvent `json:"serviceHistory"`
}

// Service collects host telemetry, manages historical series, and runs diagnostics.
type Service struct {
	cfg         config.Config
	sitesSvc    *sites.Service
	servicesMgr *services.Manager
	uptimeSvc   *uptime.Service
	alertsSvc   *alerts.Service

	sampleInterval time.Duration
	statePath      string

	mu             sync.Mutex
	highRes        []MetricPoint // 10s samples up to 1h
	mediumRes      []MetricPoint // 2.5m buckets up to 24h
	longRes        []MetricPoint // 1h buckets up to 30d
	serviceHistory []ServiceHistoryEvent
	lastSvcState   map[string]string
	svcDownSince   map[string]time.Time
	eventSeq       uint64

	lastMedBucket  time.Time
	lastLongBucket time.Time

	collector *platformCollector

	stopCh  chan struct{}
	doneCh  chan struct{}
	started bool
}

// New constructs a monitoring Service. All service dependencies may be nil for tests.
func New(cfg config.Config, sitesSvc *sites.Service, servicesMgr *services.Manager, uptimeSvc *uptime.Service, alertsSvc *alerts.Service) *Service {
	statePath := ""
	if strings.TrimSpace(cfg.StateDir) != "" {
		statePath = filepath.Join(cfg.StateDir, "monitoring_history.json")
	}

	s := &Service{
		cfg:            cfg,
		sitesSvc:       sitesSvc,
		servicesMgr:    servicesMgr,
		uptimeSvc:      uptimeSvc,
		alertsSvc:      alertsSvc,
		sampleInterval: defaultSampleInterval,
		statePath:      statePath,
		lastSvcState:   make(map[string]string),
		svcDownSince:   make(map[string]time.Time),
		collector:      newPlatformCollector(cfg),
	}
	s.loadHistory()
	return s
}

// Start begins the background 10-second telemetry sampler. Safe to call multiple times.
func (s *Service) Start() {
	s.mu.Lock()
	if s.started {
		s.mu.Unlock()
		return
	}
	s.started = true
	s.stopCh = make(chan struct{})
	s.doneCh = make(chan struct{})
	interval := s.sampleInterval
	if interval <= 0 {
		interval = defaultSampleInterval
	}
	s.mu.Unlock()

	go s.runLoop(interval)
}

// Stop halts the background sampler and flushes history to disk.
func (s *Service) Stop() {
	s.mu.Lock()
	if !s.started {
		s.mu.Unlock()
		return
	}
	s.started = false
	close(s.stopCh)
	doneCh := s.doneCh
	s.mu.Unlock()

	<-doneCh
	s.saveHistory()
}

func (s *Service) runLoop(interval time.Duration) {
	defer close(s.doneCh)

	// Take an initial sample immediately so history is populated right away.
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	s.sampleOnce(ctx)
	cancel()

	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	saveTick := 0
	for {
		select {
		case <-s.stopCh:
			return
		case <-ticker.C:
			c, cCancel := context.WithTimeout(context.Background(), 5*time.Second)
			s.sampleOnce(c)
			cCancel()

			saveTick++
			if saveTick >= 6 { // persist roughly every 60s
				saveTick = 0
				s.saveHistory()
			}
		}
	}
}

func (s *Service) sampleOnce(ctx context.Context) {
	snap := s.collector.collect()
	pt := pointFromSnapshot(snap)
	s.RecordPoint(pt)
	s.pollServiceTransitions(ctx)
}

func pointFromSnapshot(snap Snapshot) MetricPoint {
	var memPct, swapPct float64
	if snap.Memory.TotalBytes > 0 {
		memPct = round2(float64(snap.Memory.UsedBytes) / float64(snap.Memory.TotalBytes) * 100)
	}
	if snap.Memory.SwapTotalBytes > 0 {
		swapPct = round2(float64(snap.Memory.SwapUsedBytes) / float64(snap.Memory.SwapTotalBytes) * 100)
	}
	var gpuPct float64
	if len(snap.GPUs) > 0 {
		for _, g := range snap.GPUs {
			gpuPct += g.UtilPercent
		}
		gpuPct = round2(gpuPct / float64(len(snap.GPUs)))
	}
	return MetricPoint{
		Timestamp:    snap.CollectedAt,
		CPUPercent:   round2(snap.CPU.UsagePercent),
		MemPercent:   memPct,
		SwapPercent:  swapPct,
		NetRxBps:     round2(snap.Network.TotalRxBps),
		NetTxBps:     round2(snap.Network.TotalTxBps),
		DiskReadBps:  round2(snap.DiskIO.TotalReadBps),
		DiskWriteBps: round2(snap.DiskIO.TotalWriteBps),
		Load1:        round2(snap.CPU.Load1),
		GPUPercent:   gpuPct,
	}
}

// RecordPoint inserts a telemetry point into the multi-resolution ring buffers.
func (s *Service) RecordPoint(pt MetricPoint) {
	if pt.Timestamp.IsZero() {
		pt.Timestamp = time.Now().UTC()
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	s.highRes = append(s.highRes, pt)
	if len(s.highRes) > maxHighResPoints {
		s.highRes = s.highRes[len(s.highRes)-maxHighResPoints:]
	}

	// Medium resolution: 2.5m buckets (covers 6h and 24h cleanly).
	medBucket := pt.Timestamp.Truncate(150 * time.Second)
	if len(s.mediumRes) == 0 || medBucket.After(s.lastMedBucket) {
		s.lastMedBucket = medBucket
		s.mediumRes = append(s.mediumRes, pt)
		if len(s.mediumRes) > maxMediumResPoints {
			s.mediumRes = s.mediumRes[len(s.mediumRes)-maxMediumResPoints:]
		}
	} else {
		// Average/update the current bucket's latest values.
		last := &s.mediumRes[len(s.mediumRes)-1]
		*last = mergePoints(*last, pt)
	}

	// Long resolution: 1h buckets (covers 7d and 30d cleanly).
	longBucket := pt.Timestamp.Truncate(time.Hour)
	if len(s.longRes) == 0 || longBucket.After(s.lastLongBucket) {
		s.lastLongBucket = longBucket
		s.longRes = append(s.longRes, pt)
		if len(s.longRes) > maxLongResPoints {
			s.longRes = s.longRes[len(s.longRes)-maxLongResPoints:]
		}
	} else {
		last := &s.longRes[len(s.longRes)-1]
		*last = mergePoints(*last, pt)
	}
}

func mergePoints(a, b MetricPoint) MetricPoint {
	return MetricPoint{
		Timestamp:    b.Timestamp,
		CPUPercent:   round2((a.CPUPercent + b.CPUPercent) / 2),
		MemPercent:   round2((a.MemPercent + b.MemPercent) / 2),
		SwapPercent:  round2((a.SwapPercent + b.SwapPercent) / 2),
		NetRxBps:     round2((a.NetRxBps + b.NetRxBps) / 2),
		NetTxBps:     round2((a.NetTxBps + b.NetTxBps) / 2),
		DiskReadBps:  round2((a.DiskReadBps + b.DiskReadBps) / 2),
		DiskWriteBps: round2((a.DiskWriteBps + b.DiskWriteBps) / 2),
		Load1:        round2((a.Load1 + b.Load1) / 2),
		GPUPercent:   round2((a.GPUPercent + b.GPUPercent) / 2),
	}
}

// Snapshot collects live host metrics and attaches historical points for the requested range.
func (s *Service) Snapshot(ctx context.Context, rangeStr string) Snapshot {
	r := ParseTimeRange(rangeStr)
	snap := s.collector.collect()
	snap.Range = r

	// Record live sample if no recent sample exists within the last 5 seconds.
	s.mu.Lock()
	needRecord := len(s.highRes) == 0 || snap.CollectedAt.Sub(s.highRes[len(s.highRes)-1].Timestamp) >= 5*time.Second
	s.mu.Unlock()
	if needRecord {
		s.RecordPoint(pointFromSnapshot(snap))
	}

	snap.History = s.HistoryForRange(r)
	return snap
}

// HistoryForRange returns sorted historical points within the specified range window.
func (s *Service) HistoryForRange(r TimeRange) []MetricPoint {
	s.mu.Lock()
	defer s.mu.Unlock()

	cutoff := time.Now().UTC().Add(-rangeDuration(r))
	var src []MetricPoint
	switch r {
	case Range1h:
		src = s.highRes
	case Range6h, Range24h:
		src = s.mediumRes
	case Range7d, Range30d:
		src = s.longRes
	default:
		src = s.highRes
	}

	out := make([]MetricPoint, 0, len(src))
	for _, pt := range src {
		if !pt.Timestamp.Before(cutoff) {
			out = append(out, pt)
		}
	}
	// If medium/long hasn't accumulated yet (e.g. fresh start), fall back to highRes points in window.
	if len(out) == 0 && len(s.highRes) > 0 {
		for _, pt := range s.highRes {
			if !pt.Timestamp.Before(cutoff) {
				out = append(out, pt)
			}
		}
	}

	sort.Slice(out, func(i, j int) bool {
		return out[i].Timestamp.Before(out[j].Timestamp)
	})
	return out
}

// RecordServiceEvent records a managed service lifecycle event (crash, restart, stop, start, repair).
func (s *Service) RecordServiceEvent(service, event, detail string, downtimeSeconds int64) ServiceHistoryEvent {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.eventSeq++
	ev := ServiceHistoryEvent{
		ID:              fmt.Sprintf("svc-%d-%d", time.Now().UnixMilli(), s.eventSeq),
		Service:         strings.TrimSpace(service),
		Event:           strings.TrimSpace(event),
		Detail:          strings.TrimSpace(detail),
		DowntimeSeconds: downtimeSeconds,
		Timestamp:       time.Now().UTC(),
	}
	s.serviceHistory = append([]ServiceHistoryEvent{ev}, s.serviceHistory...)
	if len(s.serviceHistory) > maxServiceEvents {
		s.serviceHistory = s.serviceHistory[:maxServiceEvents]
	}
	return ev
}

// GetServiceHistory returns recent service lifecycle events, newest first.
func (s *Service) GetServiceHistory(ctx context.Context, limit int) []ServiceHistoryEvent {
	s.pollServiceTransitions(ctx)

	s.mu.Lock()
	defer s.mu.Unlock()

	if len(s.serviceHistory) == 0 && s.cfg.DryRun {
		return s.dryRunServiceHistory()
	}

	n := len(s.serviceHistory)
	if limit > 0 && limit < n {
		n = limit
	}
	out := make([]ServiceHistoryEvent, n)
	copy(out, s.serviceHistory[:n])
	return out
}

func (s *Service) pollServiceTransitions(ctx context.Context) {
	if s.servicesMgr == nil {
		return
	}
	statuses := s.servicesMgr.List(ctx)
	now := time.Now().UTC()

	for _, st := range statuses {
		s.mu.Lock()
		prev, known := s.lastSvcState[st.Name]
		s.lastSvcState[st.Name] = st.State

		if !known {
			if st.State != "running" && st.State != "active" {
				s.svcDownSince[st.Name] = now
			}
			s.mu.Unlock()
			continue
		}

		isUp := st.State == "running" || st.State == "active"
		wasUp := prev == "running" || prev == "active"

		if wasUp && !isUp {
			s.svcDownSince[st.Name] = now
			s.mu.Unlock()
			evType := "stop"
			if st.State == "failed" || st.State == "crashed" || st.State == "error" {
				evType = "crash"
			}
			s.RecordServiceEvent(st.Name, evType, fmt.Sprintf("Service transitioned from %s to %s (%s)", prev, st.State, st.Details), 0)
			continue
		}

		if !wasUp && isUp {
			var downSec int64
			if downAt, ok := s.svcDownSince[st.Name]; ok {
				downSec = int64(now.Sub(downAt).Seconds())
				if downSec < 0 {
					downSec = 0
				}
				delete(s.svcDownSince, st.Name)
			}
			s.mu.Unlock()
			s.RecordServiceEvent(st.Name, "restart", fmt.Sprintf("Service recovered from %s to %s", prev, st.State), downSec)
			continue
		}

		s.mu.Unlock()
	}
}

func (s *Service) dryRunServiceHistory() []ServiceHistoryEvent {
	now := time.Now().UTC()
	return []ServiceHistoryEvent{
		{
			ID:              "demo-svc-1",
			Service:         "php-fpm",
			Event:           "restart",
			Detail:          "Graceful worker reload after memory limit reached",
			DowntimeSeconds: 2,
			Timestamp:       now.Add(-42 * time.Minute),
		},
		{
			ID:              "demo-svc-2",
			Service:         "nginx",
			Event:           "start",
			Detail:          "Configuration reloaded and workers active",
			DowntimeSeconds: 0,
			Timestamp:       now.Add(-3 * time.Hour),
		},
		{
			ID:              "demo-svc-3",
			Service:         "mysql",
			Event:           "crash",
			Detail:          "OOM killer terminated mysqld; systemd auto-restarted",
			DowntimeSeconds: 14,
			Timestamp:       now.Add(-18 * time.Hour),
		},
	}
}

// SiteStats aggregates per-site resource consumption, uptime, latency, and HTTP error counts.
func (s *Service) SiteStats(ctx context.Context) []SiteResourceStat {
	if s.sitesSvc == nil {
		if s.cfg.DryRun {
			return s.dryRunSiteStats()
		}
		return []SiteResourceStat{}
	}

	siteList := s.sitesSvc.List()
	if len(siteList) == 0 {
		if s.cfg.DryRun {
			return s.dryRunSiteStats()
		}
		return []SiteResourceStat{}
	}

	out := make([]SiteResourceStat, 0, len(siteList))
	for i, site := range siteList {
		stat := SiteResourceStat{
			Domain:        site.Domain,
			Status:        site.Status,
			UptimePercent: 100.0,
		}
		if stat.Status == "" {
			stat.Status = "active"
		}

		if s.cfg.DryRun {
			stat.CPUPercent = round2(1.2 + float64(i%5)*1.4)
			stat.MemoryBytes = uint64(64+i*32) * 1024 * 1024
			stat.DiskBytes = uint64(180+i*120) * 1024 * 1024
			stat.AvgResponseMs = round2(38 + float64(i*14))
			stat.HTTPErrors = i % 3
			now := time.Now().UTC()
			stat.LastCheckedAt = &now
		} else {
			if site.Root != "" {
				stat.DiskBytes = dirSizeBounded(site.Root, 5000)
			}
			stat.HTTPErrors = s.countSiteHTTPErrors(site.Domain)
		}

		if s.uptimeSvc != nil {
			if rep, err := s.uptimeSvc.GetReport(site.Domain); err == nil {
				stat.UptimePercent = round2(rep.UptimePercent)
				stat.LastCheckedAt = rep.LastChecked
				if !rep.Up && rep.Status == "down" {
					stat.Status = "down"
				}
				if len(rep.Checks) > 0 {
					var sum int64
					for _, c := range rep.Checks {
						sum += c.LatencyMs
					}
					stat.AvgResponseMs = round2(float64(sum) / float64(len(rep.Checks)))
				}
			}
		}

		out = append(out, stat)
	}
	return out
}

func (s *Service) dryRunSiteStats() []SiteResourceStat {
	now := time.Now().UTC()
	return []SiteResourceStat{
		{
			Domain:        "app.clouddeck.local",
			Status:        "active",
			CPUPercent:    4.8,
			MemoryBytes:   192 * 1024 * 1024,
			DiskBytes:     540 * 1024 * 1024,
			UptimePercent: 99.98,
			AvgResponseMs: 42.5,
			HTTPErrors:    1,
			LastCheckedAt: &now,
		},
		{
			Domain:        "api.clouddeck.local",
			Status:        "active",
			CPUPercent:    7.2,
			MemoryBytes:   256 * 1024 * 1024,
			DiskBytes:     310 * 1024 * 1024,
			UptimePercent: 99.95,
			AvgResponseMs: 68.1,
			HTTPErrors:    3,
			LastCheckedAt: &now,
		},
		{
			Domain:        "blog.clouddeck.local",
			Status:        "active",
			CPUPercent:    1.9,
			MemoryBytes:   96 * 1024 * 1024,
			DiskBytes:     1280 * 1024 * 1024,
			UptimePercent: 100.0,
			AvgResponseMs: 29.4,
			HTTPErrors:    0,
			LastCheckedAt: &now,
		},
	}
}

func (s *Service) countSiteHTTPErrors(domain string) int {
	if strings.TrimSpace(s.cfg.LogDir) == "" {
		return 0
	}
	logPath := filepath.Join(s.cfg.LogDir, domain+".access.log")
	f, err := os.Open(logPath)
	if err != nil {
		return 0
	}
	defer f.Close()

	// Read up to the last 256 KiB of the access log.
	const tailBytes = 256 * 1024
	if info, err := f.Stat(); err == nil && info.Size() > tailBytes {
		_, _ = f.Seek(-tailBytes, io.SeekEnd)
	}
	scanner := bufio.NewScanner(f)
	errorsCount := 0
	for scanner.Scan() {
		line := scanner.Text()
		// Look for `" <status> ` pattern in standard nginx access logs.
		idx := strings.Index(line, `" `)
		if idx < 0 || len(line) < idx+5 {
			continue
		}
		codeStr := line[idx+2 : idx+5]
		if code, err := strconv.Atoi(codeStr); err == nil && code >= 400 && code < 600 {
			errorsCount++
		}
	}
	return errorsCount
}

func dirSizeBounded(root string, maxEntries int) uint64 {
	var total uint64
	count := 0
	_ = filepath.WalkDir(root, func(_ string, d fs.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		count++
		if count > maxEntries {
			return fs.SkipAll
		}
		if !d.IsDir() {
			if info, err := d.Info(); err == nil {
				total += uint64(info.Size())
			}
		}
		return nil
	})
	return total
}

// Diagnose inspects live metrics, historical spikes, service crashes, and site errors
// to produce a root-cause diagnosis with actionable recommendations.
func (s *Service) Diagnose(ctx context.Context, rangeStr string) Diagnosis {
	r := ParseTimeRange(rangeStr)
	snap := s.Snapshot(ctx, string(r))
	siteStats := s.SiteStats(ctx)
	svcEvents := s.GetServiceHistory(ctx, 50)

	findings := make([]DiagnosisFinding, 0)
	recs := make([]string, 0)
	severity := "healthy"

	escalate := func(level string) {
		if level == "critical" {
			severity = "critical"
		} else if level == "warning" && severity == "healthy" {
			severity = "warning"
		}
	}

	// 1. CPU & Load inspection (current + historical peak)
	peakCPU := snap.CPU.UsagePercent
	for _, pt := range snap.History {
		if pt.CPUPercent > peakCPU {
			peakCPU = pt.CPUPercent
		}
	}
	if snap.CPU.UsagePercent >= 90 || peakCPU >= 95 {
		escalate("critical")
		findings = append(findings, DiagnosisFinding{
			Title:  "High CPU saturation detected",
			Detail: fmt.Sprintf("Current CPU is %.1f%% (peak %.1f%% over %s) with 1m load %.2f across %d cores.", snap.CPU.UsagePercent, peakCPU, r, snap.CPU.Load1, snap.CPU.Cores),
			Metric: fmt.Sprintf("%.1f%% CPU", snap.CPU.UsagePercent),
		})
		recs = append(recs, "Inspect top CPU consumers in the Processes tab and check for runaway PHP-FPM or database queries.")
	} else if snap.CPU.UsagePercent >= 75 || peakCPU >= 85 {
		escalate("warning")
		findings = append(findings, DiagnosisFinding{
			Title:  "Elevated CPU utilization",
			Detail: fmt.Sprintf("CPU reached %.1f%% (current %.1f%%) during the %s window.", peakCPU, snap.CPU.UsagePercent, r),
			Metric: fmt.Sprintf("%.1f%% peak", peakCPU),
		})
		recs = append(recs, "Enable page caching or tune PHP-FPM max_children if spikes correlate with web traffic.")
	}

	if snap.CPU.IOWaitPercent >= 15 {
		escalate("warning")
		findings = append(findings, DiagnosisFinding{
			Title:  "Elevated CPU I/O wait",
			Detail: fmt.Sprintf("CPU I/O wait is %.1f%%, indicating processes are stalling on disk operations.", snap.CPU.IOWaitPercent),
			Metric: fmt.Sprintf("%.1f%% iowait", snap.CPU.IOWaitPercent),
		})
		recs = append(recs, "Check Disk I/O latency and consider offloading heavy backups or database writes.")
	}

	// 2. Memory & Swap pressure
	var memPct, swapPct float64
	if snap.Memory.TotalBytes > 0 {
		memPct = float64(snap.Memory.UsedBytes) / float64(snap.Memory.TotalBytes) * 100
	}
	if snap.Memory.SwapTotalBytes > 0 {
		swapPct = float64(snap.Memory.SwapUsedBytes) / float64(snap.Memory.SwapTotalBytes) * 100
	}
	if memPct >= 90 {
		escalate("critical")
		findings = append(findings, DiagnosisFinding{
			Title:  "Critical memory pressure",
			Detail: fmt.Sprintf("RAM usage is %.1f%% (%d MiB used of %d MiB); OOM killer risk is high.", memPct, snap.Memory.UsedBytes/(1024*1024), snap.Memory.TotalBytes/(1024*1024)),
			Metric: fmt.Sprintf("%.1f%% RAM", memPct),
		})
		recs = append(recs, "Reduce innodb_buffer_pool_size or PHP-FPM worker count to prevent OOM kills.")
	} else if memPct >= 80 || swapPct >= 50 {
		escalate("warning")
		findings = append(findings, DiagnosisFinding{
			Title:  "Memory / swap pressure",
			Detail: fmt.Sprintf("RAM is at %.1f%% and swap usage is %.1f%%.", memPct, swapPct),
			Metric: fmt.Sprintf("%.1f%% RAM / %.1f%% Swap", memPct, swapPct),
		})
		recs = append(recs, "Review memory-heavy processes and verify swap thrashing is not degrading response times.")
	}

	// 3. Disk I/O & Hardware sensors
	if snap.DiskIO.AvgLatencyMs >= 25 {
		escalate("warning")
		findings = append(findings, DiagnosisFinding{
			Title:  "High disk I/O latency",
			Detail: fmt.Sprintf("Average block device latency is %.1f ms across %d devices.", snap.DiskIO.AvgLatencyMs, len(snap.DiskIO.Devices)),
			Metric: fmt.Sprintf("%.1f ms", snap.DiskIO.AvgLatencyMs),
		})
		recs = append(recs, "Audit slow SQL queries and large log writes contributing to disk queue depth.")
	}

	for _, sensor := range snap.Hardware {
		if sensor.Status == "critical" {
			escalate("critical")
			findings = append(findings, DiagnosisFinding{
				Title:  fmt.Sprintf("Critical hardware reading: %s", sensor.Name),
				Detail: fmt.Sprintf("Sensor %s (%s) reported %.1f%s.", sensor.Name, sensor.Type, sensor.Value, sensor.Unit),
				Metric: fmt.Sprintf("%.1f%s", sensor.Value, sensor.Unit),
			})
			recs = append(recs, fmt.Sprintf("Investigate %s immediately to prevent hardware throttling or disk exhaustion.", sensor.Name))
		} else if sensor.Status == "warning" {
			escalate("warning")
			findings = append(findings, DiagnosisFinding{
				Title:  fmt.Sprintf("Hardware warning: %s", sensor.Name),
				Detail: fmt.Sprintf("Sensor %s (%s) is elevated at %.1f%s.", sensor.Name, sensor.Type, sensor.Value, sensor.Unit),
				Metric: fmt.Sprintf("%.1f%s", sensor.Value, sensor.Unit),
			})
		}
	}

	// 4. Service crashes & downtime within the requested window
	cutoff := time.Now().UTC().Add(-rangeDuration(r))
	crashes := 0
	var totalDowntime int64
	crashedServices := make(map[string]bool)
	for _, ev := range svcEvents {
		if ev.Timestamp.Before(cutoff) {
			continue
		}
		if ev.Event == "crash" {
			crashes++
			crashedServices[ev.Service] = true
		}
		totalDowntime += ev.DowntimeSeconds
	}
	if crashes > 0 {
		escalate("critical")
		names := make([]string, 0, len(crashedServices))
		for k := range crashedServices {
			names = append(names, k)
		}
		sort.Strings(names)
		findings = append(findings, DiagnosisFinding{
			Title:  "Managed service crash history",
			Detail: fmt.Sprintf("Detected %d crash event(s) affecting [%s] with %ds total recorded downtime.", crashes, strings.Join(names, ", "), totalDowntime),
			Metric: fmt.Sprintf("%d crashes", crashes),
		})
		recs = append(recs, "Inspect systemd journal logs for crashed services and run Service Repair if configuration drift occurred.")
	}

	// 5. Site HTTP errors & availability
	for _, st := range siteStats {
		if st.Status == "down" || st.UptimePercent < 98.0 {
			escalate("critical")
			findings = append(findings, DiagnosisFinding{
				Title:  fmt.Sprintf("Site availability degraded: %s", st.Domain),
				Detail: fmt.Sprintf("%s is %s (uptime %.2f%%, avg latency %.1f ms).", st.Domain, st.Status, st.UptimePercent, st.AvgResponseMs),
				Metric: fmt.Sprintf("%.2f%% uptime", st.UptimePercent),
			})
			recs = append(recs, fmt.Sprintf("Check Nginx vhost and PHP-FPM upstream health for %s.", st.Domain))
		} else if st.HTTPErrors >= 10 {
			escalate("warning")
			findings = append(findings, DiagnosisFinding{
				Title:  fmt.Sprintf("Elevated HTTP errors on %s", st.Domain),
				Detail: fmt.Sprintf("Observed %d 4xx/5xx responses in recent access logs.", st.HTTPErrors),
				Metric: fmt.Sprintf("%d errors", st.HTTPErrors),
			})
			recs = append(recs, fmt.Sprintf("Inspect Traffic & Error logs for %s to identify failing endpoints.", st.Domain))
		}
	}

	var summary string
	if len(findings) == 0 {
		summary = fmt.Sprintf("All systems healthy over the %s window. CPU %.1f%%, RAM %.1f%%, Load %.2f.", r, snap.CPU.UsagePercent, memPct, snap.CPU.Load1)
		recs = append(recs, "No action required. Continue monitoring baseline trends.")
	} else {
		summary = fmt.Sprintf("Detected %d %s issue(s) over %s: primary culprit is %s.", len(findings), severity, r, findings[0].Title)
	}

	return Diagnosis{
		Severity:        severity,
		Summary:         summary,
		Findings:        findings,
		Recommendations: recs,
		GeneratedAt:     time.Now().UTC(),
	}
}

func (s *Service) loadHistory() {
	if s.statePath == "" {
		return
	}
	raw, err := os.ReadFile(s.statePath)
	if err != nil {
		return
	}
	var st persistedHistory
	if err := json.Unmarshal(raw, &st); err != nil {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.highRes = st.HighRes
	s.mediumRes = st.MediumRes
	s.longRes = st.LongRes
	s.serviceHistory = st.ServiceHistory
	if len(s.mediumRes) > 0 {
		s.lastMedBucket = s.mediumRes[len(s.mediumRes)-1].Timestamp.Truncate(150 * time.Second)
	}
	if len(s.longRes) > 0 {
		s.lastLongBucket = s.longRes[len(s.longRes)-1].Timestamp.Truncate(time.Hour)
	}
}

func (s *Service) saveHistory() {
	if s.statePath == "" {
		return
	}
	s.mu.Lock()
	st := persistedHistory{
		HighRes:        append([]MetricPoint(nil), s.highRes...),
		MediumRes:      append([]MetricPoint(nil), s.mediumRes...),
		LongRes:        append([]MetricPoint(nil), s.longRes...),
		ServiceHistory: append([]ServiceHistoryEvent(nil), s.serviceHistory...),
	}
	s.mu.Unlock()

	if err := os.MkdirAll(filepath.Dir(s.statePath), 0o755); err != nil {
		return
	}
	data, err := json.MarshalIndent(st, "", "  ")
	if err != nil {
		return
	}
	tmp := s.statePath + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return
	}
	_ = os.Rename(tmp, s.statePath)
}

func round2(v float64) float64 {
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return math.Round(v*100) / 100
}

// buildDryRunSnapshot generates realistic Netdata-style telemetry when cfg.DryRun is true.
func buildDryRunSnapshot(cfg config.Config) Snapshot {
	now := time.Now().UTC()
	host, _ := os.Hostname()
	if host == "" {
		host = "clouddeck-node-01"
	}

	// Deterministic gentle wave based on current second so live refresh feels alive.
	phase := float64(now.Unix()%60) / 60.0 * 2 * math.Pi
	wave := math.Sin(phase)

	cores := runtime.NumCPU()
	if cores < 2 {
		cores = 4
	}
	if cores > 8 {
		cores = 8
	}
	perCore := make([]CPUCoreStat, cores)
	var sumCore float64
	for i := 0; i < cores; i++ {
		u := round2(22.0 + float64((i*7)%19) + wave*6.5)
		if u < 2 {
			u = 2
		}
		if u > 95 {
			u = 95
		}
		perCore[i] = CPUCoreStat{Core: i, UsagePercent: u}
		sumCore += u
	}
	avgCPU := round2(sumCore / float64(cores))

	totalMem := uint64(16) * 1024 * 1024 * 1024
	usedMem := uint64(float64(totalMem) * (0.54 + wave*0.03))
	buffers := uint64(512) * 1024 * 1024
	cached := uint64(3200) * 1024 * 1024
	freeMem := totalMem - usedMem - buffers - cached
	availMem := freeMem + buffers + cached

	rx1 := round2(1850000 + wave*350000)
	tx1 := round2(940000 + wave*210000)

	readBps := round2(14500000 + wave*2500000)
	writeBps := round2(6800000 + wave*1200000)

	return Snapshot{
		Range:         Range1h,
		CollectedAt:   now,
		Hostname:      host,
		OS:            runtime.GOOS,
		Kernel:        "6.8.0-clouddeck",
		UptimeSeconds: 86400*14 + uint64(now.Unix()%86400),
		CPU: CPUStats{
			Cores:         cores,
			UsagePercent:  avgCPU,
			UserPercent:   round2(avgCPU * 0.68),
			SystemPercent: round2(avgCPU * 0.24),
			IOWaitPercent: round2(avgCPU * 0.08),
			Load1:         round2(1.15 + wave*0.25),
			Load5:         1.08,
			Load15:        0.96,
			PerCore:       perCore,
		},
		Memory: MemoryBreakdown{
			TotalBytes:     totalMem,
			UsedBytes:      usedMem,
			FreeBytes:      freeMem,
			AvailableBytes: availMem,
			BuffersBytes:   buffers,
			CachedBytes:    cached,
			SwapTotalBytes: 2 * 1024 * 1024 * 1024,
			SwapUsedBytes:  128 * 1024 * 1024,
		},
		Network: NetworkStats{
			TotalRxBps: rx1,
			TotalTxBps: tx1,
			Interfaces: []NetworkInterfaceStat{
				{
					Name:            "eth0",
					RxBps:           rx1,
					TxBps:           tx1,
					RxTotalBytes:    48291038412,
					TxTotalBytes:    29184710294,
					RxPacketsPerSec: round2(rx1 / 1100),
					TxPacketsPerSec: round2(tx1 / 1100),
				},
			},
		},
		DiskIO: DiskIOStats{
			TotalReadBps:  readBps,
			TotalWriteBps: writeBps,
			TotalIOPS:     round2(420 + wave*65),
			AvgLatencyMs:  round2(1.8 + math.Abs(wave)*0.6),
			Devices: []DiskIOStat{
				{
					Device:    "nvme0n1",
					ReadBps:   readBps,
					WriteBps:  writeBps,
					ReadIOPS:  260,
					WriteIOPS: 160,
					LatencyMs: round2(1.8 + math.Abs(wave)*0.6),
				},
			},
		},
		GPUs: []GPUStat{
			{
				Index:            0,
				Name:             "Virtual / Integrated GPU",
				Vendor:           "CloudDeck",
				UtilPercent:      round2(16.0 + math.Abs(wave)*12.0),
				MemoryUsedBytes:  1024 * 1024 * 1024,
				MemoryTotalBytes: 8 * 1024 * 1024 * 1024,
				TempCelsius:      round2(51.0 + wave*2.0),
			},
		},
		Hardware: []HardwareSensor{
			{Name: "CPU Package", Type: "temperature", Value: round2(48.5 + wave*2.0), Unit: "°C", Status: "ok"},
			{Name: "NVMe0 Composite", Type: "temperature", Value: round2(39.0 + wave*1.2), Unit: "°C", Status: "ok"},
			{Name: "Root Filesystem (/ )", Type: "disk_health", Value: 42.0, Unit: "%", Status: "ok"},
		},
		History: []MetricPoint{},
	}
}
