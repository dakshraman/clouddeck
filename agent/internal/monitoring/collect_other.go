//go:build !linux

package monitoring

import (
	"os"
	"runtime"
	"time"

	"clouddeck/agent/internal/config"
)

type platformCollector struct {
	cfg config.Config
}

func newPlatformCollector(cfg config.Config) *platformCollector {
	return &platformCollector{cfg: cfg}
}

func (c *platformCollector) collect() Snapshot {
	if c.cfg.DryRun {
		return buildDryRunSnapshot(c.cfg)
	}

	now := time.Now().UTC()
	host, _ := os.Hostname()
	if host == "" {
		host = "localhost"
	}
	cores := runtime.NumCPU()
	if cores < 1 {
		cores = 1
	}
	perCore := make([]CPUCoreStat, cores)
	for i := 0; i < cores; i++ {
		perCore[i] = CPUCoreStat{Core: i, UsagePercent: 0}
	}

	return Snapshot{
		Range:         Range1h,
		CollectedAt:   now,
		Hostname:      host,
		OS:            runtime.GOOS,
		Kernel:        runtime.GOARCH,
		UptimeSeconds: 0,
		CPU: CPUStats{
			Cores:   cores,
			PerCore: perCore,
		},
		Memory:   MemoryBreakdown{},
		Network:  NetworkStats{Interfaces: []NetworkInterfaceStat{}},
		DiskIO:   DiskIOStats{Devices: []DiskIOStat{}},
		GPUs:     []GPUStat{},
		Hardware: []HardwareSensor{},
		History:  []MetricPoint{},
	}
}
