//go:build linux

package monitoring

import (
	"bufio"
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"clouddeck/agent/internal/config"
)

type cpuRaw struct {
	user, nice, system, idle, iowait, irq, softirq, steal uint64
}

func (c cpuRaw) total() uint64 {
	return c.user + c.nice + c.system + c.idle + c.iowait + c.irq + c.softirq + c.steal
}

type netRaw struct {
	rxBytes, rxPackets, txBytes, txPackets uint64
}

type diskRaw struct {
	readsCompleted  uint64
	sectorsRead     uint64
	readTimeMs      uint64
	writesCompleted uint64
	sectorsWritten  uint64
	writeTimeMs     uint64
	ioTimeMs        uint64
}

type platformCollector struct {
	cfg config.Config

	mu       sync.Mutex
	lastTime time.Time
	prevCPU  *cpuRaw
	prevCore map[int]cpuRaw
	prevNet  map[string]netRaw
	prevDisk map[string]diskRaw
}

func newPlatformCollector(cfg config.Config) *platformCollector {
	return &platformCollector{
		cfg:      cfg,
		prevCore: make(map[int]cpuRaw),
		prevNet:  make(map[string]netRaw),
		prevDisk: make(map[string]diskRaw),
	}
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

	c.mu.Lock()
	defer c.mu.Unlock()

	// If this is the very first sample, prime the CPU/Net/Disk counters with a
	// short 60ms window so the initial snapshot has non-zero live deltas.
	if c.prevCPU == nil {
		agg, cores := readProcStat()
		c.prevCPU = &agg
		c.prevCore = cores
		c.prevNet = readProcNetDev()
		c.prevDisk = readProcDiskstats()
		c.lastTime = now
		time.Sleep(60 * time.Millisecond)
		now = time.Now().UTC()
	}

	dt := now.Sub(c.lastTime).Seconds()
	if dt <= 0 {
		dt = 0.06
	}

	// CPU
	agg, cores := readProcStat()
	usagePct, userPct, sysPct, iowaitPct := calcCPUDelta(*c.prevCPU, agg)
	perCore := make([]CPUCoreStat, 0, len(cores))
	for i := 0; i < len(cores); i++ {
		if cur, ok := cores[i]; ok {
			prev := c.prevCore[i]
			u, _, _, _ := calcCPUDelta(prev, cur)
			perCore = append(perCore, CPUCoreStat{Core: i, UsagePercent: u})
		}
	}
	c.prevCPU = &agg
	c.prevCore = cores

	l1, l5, l15 := readProcLoadavg()
	numCores := len(perCore)
	if numCores == 0 {
		numCores = runtime.NumCPU()
	}

	// Memory
	mem := readProcMeminfo()

	// Network
	curNet := readProcNetDev()
	netStats := NetworkStats{Interfaces: make([]NetworkInterfaceStat, 0, len(curNet))}
	for name, cur := range curNet {
		prev, ok := c.prevNet[name]
		var rxBps, txBps, rxPps, txPps float64
		if ok {
			if cur.rxBytes >= prev.rxBytes {
				rxBps = round2(float64(cur.rxBytes-prev.rxBytes) / dt)
			}
			if cur.txBytes >= prev.txBytes {
				txBps = round2(float64(cur.txBytes-prev.txBytes) / dt)
			}
			if cur.rxPackets >= prev.rxPackets {
				rxPps = round2(float64(cur.rxPackets-prev.rxPackets) / dt)
			}
			if cur.txPackets >= prev.txPackets {
				txPps = round2(float64(cur.txPackets-prev.txPackets) / dt)
			}
		}
		netStats.TotalRxBps = round2(netStats.TotalRxBps + rxBps)
		netStats.TotalTxBps = round2(netStats.TotalTxBps + txBps)
		netStats.Interfaces = append(netStats.Interfaces, NetworkInterfaceStat{
			Name:            name,
			RxBps:           rxBps,
			TxBps:           txBps,
			RxTotalBytes:    cur.rxBytes,
			TxTotalBytes:    cur.txBytes,
			RxPacketsPerSec: rxPps,
			TxPacketsPerSec: txPps,
		})
	}
	c.prevNet = curNet

	// Disk I/O
	curDisk := readProcDiskstats()
	diskStats := DiskIOStats{Devices: make([]DiskIOStat, 0, len(curDisk))}
	var latencySum float64
	var latencyCount int
	for dev, cur := range curDisk {
		prev, ok := c.prevDisk[dev]
		var rBps, wBps, rIops, wIops, latMs float64
		if ok {
			if cur.sectorsRead >= prev.sectorsRead {
				rBps = round2(float64(cur.sectorsRead-prev.sectorsRead) * 512.0 / dt)
			}
			if cur.sectorsWritten >= prev.sectorsWritten {
				wBps = round2(float64(cur.sectorsWritten-prev.sectorsWritten) * 512.0 / dt)
			}
			dReads := uint64(0)
			if cur.readsCompleted >= prev.readsCompleted {
				dReads = cur.readsCompleted - prev.readsCompleted
				rIops = round2(float64(dReads) / dt)
			}
			dWrites := uint64(0)
			if cur.writesCompleted >= prev.writesCompleted {
				dWrites = cur.writesCompleted - prev.writesCompleted
				wIops = round2(float64(dWrites) / dt)
			}
			if dReads+dWrites > 0 {
				var dTime uint64
				if cur.readTimeMs >= prev.readTimeMs {
					dTime += cur.readTimeMs - prev.readTimeMs
				}
				if cur.writeTimeMs >= prev.writeTimeMs {
					dTime += cur.writeTimeMs - prev.writeTimeMs
				}
				latMs = round2(float64(dTime) / float64(dReads+dWrites))
				latencySum += latMs
				latencyCount++
			}
		}
		diskStats.TotalReadBps = round2(diskStats.TotalReadBps + rBps)
		diskStats.TotalWriteBps = round2(diskStats.TotalWriteBps + wBps)
		diskStats.TotalIOPS = round2(diskStats.TotalIOPS + rIops + wIops)
		diskStats.Devices = append(diskStats.Devices, DiskIOStat{
			Device:    dev,
			ReadBps:   rBps,
			WriteBps:  wBps,
			ReadIOPS:  rIops,
			WriteIOPS: wIops,
			LatencyMs: latMs,
		})
	}
	if latencyCount > 0 {
		diskStats.AvgLatencyMs = round2(latencySum / float64(latencyCount))
	}
	c.prevDisk = curDisk
	c.lastTime = now

	return Snapshot{
		Range:         Range1h,
		CollectedAt:   now,
		Hostname:      host,
		OS:            runtime.GOOS,
		Kernel:        readKernelRelease(),
		UptimeSeconds: readProcUptime(),
		CPU: CPUStats{
			Cores:         numCores,
			UsagePercent:  usagePct,
			UserPercent:   userPct,
			SystemPercent: sysPct,
			IOWaitPercent: iowaitPct,
			Load1:         l1,
			Load5:         l5,
			Load15:        l15,
			PerCore:       perCore,
		},
		Memory:   mem,
		Network:  netStats,
		DiskIO:   diskStats,
		GPUs:     readGPUs(),
		Hardware: readHardwareSensors(),
		History:  []MetricPoint{},
	}
}

func calcCPUDelta(prev, cur cpuRaw) (usage, user, sys, iowait float64) {
	prevTotal := prev.total()
	curTotal := cur.total()
	if curTotal <= prevTotal {
		return 0, 0, 0, 0
	}
	dTotal := float64(curTotal - prevTotal)
	dIdle := float64((cur.idle + cur.iowait) - (prev.idle + prev.iowait))
	if cur.idle+cur.iowait < prev.idle+prev.iowait {
		dIdle = 0
	}
	dUser := float64((cur.user + cur.nice) - (prev.user + prev.nice))
	dSys := float64((cur.system + cur.irq + cur.softirq) - (prev.system + prev.irq + prev.softirq))
	dIOWait := float64(cur.iowait - prev.iowait)

	usage = clampPct((dTotal - dIdle) / dTotal * 100)
	user = clampPct(dUser / dTotal * 100)
	sys = clampPct(dSys / dTotal * 100)
	iowait = clampPct(dIOWait / dTotal * 100)
	return usage, user, sys, iowait
}

func clampPct(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return round2(v)
}

func readProcStat() (cpuRaw, map[int]cpuRaw) {
	var agg cpuRaw
	cores := make(map[int]cpuRaw)

	f, err := os.Open("/proc/stat")
	if err != nil {
		return agg, cores
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "cpu") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 8 {
			continue
		}
		raw := cpuRaw{
			user:    parseU64(fields[1]),
			nice:    parseU64(fields[2]),
			system:  parseU64(fields[3]),
			idle:    parseU64(fields[4]),
			iowait:  parseU64(fields[5]),
			irq:     parseU64(fields[6]),
			softirq: parseU64(fields[7]),
		}
		if len(fields) > 8 {
			raw.steal = parseU64(fields[8])
		}
		if fields[0] == "cpu" {
			agg = raw
		} else if idxStr := strings.TrimPrefix(fields[0], "cpu"); idxStr != "" {
			if idx, err := strconv.Atoi(idxStr); err == nil {
				cores[idx] = raw
			}
		}
	}
	return agg, cores
}

func readProcLoadavg() (float64, float64, float64) {
	raw, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return 0, 0, 0
	}
	fields := strings.Fields(string(raw))
	if len(fields) < 3 {
		return 0, 0, 0
	}
	l1, _ := strconv.ParseFloat(fields[0], 64)
	l5, _ := strconv.ParseFloat(fields[1], 64)
	l15, _ := strconv.ParseFloat(fields[2], 64)
	return round2(l1), round2(l5), round2(l15)
}

func readProcUptime() uint64 {
	raw, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(raw))
	if len(fields) == 0 {
		return 0
	}
	v, _ := strconv.ParseFloat(fields[0], 64)
	if v < 0 {
		return 0
	}
	return uint64(v)
}

func readKernelRelease() string {
	var uts syscall.Utsname
	if err := syscall.Uname(&uts); err == nil {
		var buf []byte
		for _, b := range uts.Release {
			if b == 0 {
				break
			}
			buf = append(buf, byte(b))
		}
		if len(buf) > 0 {
			return string(buf)
		}
	}
	return "linux"
}

func readProcMeminfo() MemoryBreakdown {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return MemoryBreakdown{}
	}
	defer f.Close()

	vals := make(map[string]uint64)
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		parts := strings.SplitN(line, ":", 2)
		if len(parts) != 2 {
			continue
		}
		key := strings.TrimSpace(parts[0])
		fields := strings.Fields(parts[1])
		if len(fields) == 0 {
			continue
		}
		v := parseU64(fields[0])
		if len(fields) > 1 && strings.EqualFold(fields[1], "kB") {
			v *= 1024
		}
		vals[key] = v
	}

	total := vals["MemTotal"]
	free := vals["MemFree"]
	avail := vals["MemAvailable"]
	buffers := vals["Buffers"]
	cached := vals["Cached"] + vals["SReclaimable"]
	swapTotal := vals["SwapTotal"]
	swapFree := vals["SwapFree"]

	var used uint64
	if total > free+buffers+cached {
		used = total - free - buffers - cached
	}
	var swapUsed uint64
	if swapTotal > swapFree {
		swapUsed = swapTotal - swapFree
	}

	return MemoryBreakdown{
		TotalBytes:     total,
		UsedBytes:      used,
		FreeBytes:      free,
		AvailableBytes: avail,
		BuffersBytes:   buffers,
		CachedBytes:    cached,
		SwapTotalBytes: swapTotal,
		SwapUsedBytes:  swapUsed,
	}
}

func readProcNetDev() map[string]netRaw {
	out := make(map[string]netRaw)
	f, err := os.Open("/proc/net/dev")
	if err != nil {
		return out
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	lineNo := 0
	for scanner.Scan() {
		lineNo++
		if lineNo <= 2 {
			continue
		}
		line := scanner.Text()
		colon := strings.IndexByte(line, ':')
		if colon < 0 {
			continue
		}
		iface := strings.TrimSpace(line[:colon])
		if iface == "" || iface == "lo" {
			continue
		}
		fields := strings.Fields(line[colon+1:])
		if len(fields) < 10 {
			continue
		}
		out[iface] = netRaw{
			rxBytes:   parseU64(fields[0]),
			rxPackets: parseU64(fields[1]),
			txBytes:   parseU64(fields[8]),
			txPackets: parseU64(fields[9]),
		}
	}
	return out
}

var physicalBlockDevRe = regexp.MustCompile(`^(sd[a-z]+|vd[a-z]+|hd[a-z]+|xvd[a-z]+|nvme[0-9]+n[0-9]+|mmcblk[0-9]+)$`)

func readProcDiskstats() map[string]diskRaw {
	out := make(map[string]diskRaw)
	f, err := os.Open("/proc/diskstats")
	if err != nil {
		return out
	}
	defer f.Close()

	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) < 14 {
			continue
		}
		dev := fields[2]
		if !physicalBlockDevRe.MatchString(dev) {
			continue
		}
		out[dev] = diskRaw{
			readsCompleted:  parseU64(fields[3]),
			sectorsRead:     parseU64(fields[5]),
			readTimeMs:      parseU64(fields[6]),
			writesCompleted: parseU64(fields[7]),
			sectorsWritten:  parseU64(fields[9]),
			writeTimeMs:     parseU64(fields[10]),
			ioTimeMs:        parseU64(fields[12]),
		}
	}
	return out
}

func readHardwareSensors() []HardwareSensor {
	sensors := make([]HardwareSensor, 0)

	zones, _ := filepath.Glob("/sys/class/thermal/thermal_zone*")
	for _, zone := range zones {
		tempRaw, err := os.ReadFile(filepath.Join(zone, "temp"))
		if err != nil {
			continue
		}
		milliC, err := strconv.ParseFloat(strings.TrimSpace(string(tempRaw)), 64)
		if err != nil {
			continue
		}
		tempC := round2(milliC / 1000.0)
		name := filepath.Base(zone)
		if typeRaw, err := os.ReadFile(filepath.Join(zone, "type")); err == nil {
			if t := strings.TrimSpace(string(bytes.TrimSpace(typeRaw))); t != "" {
				name = fmt.Sprintf("%s (%s)", t, filepath.Base(zone))
			}
		}
		status := "ok"
		if tempC >= 85 {
			status = "critical"
		} else if tempC >= 75 {
			status = "warning"
		}
		sensors = append(sensors, HardwareSensor{
			Name:   name,
			Type:   "temperature",
			Value:  tempC,
			Unit:   "°C",
			Status: status,
		})
	}

	var st syscall.Statfs_t
	if err := syscall.Statfs("/", &st); err == nil && st.Blocks > 0 {
		total := float64(st.Blocks) * float64(st.Bsize)
		avail := float64(st.Bavail) * float64(st.Bsize)
		usedPct := round2((total - avail) / total * 100.0)
		status := "ok"
		if usedPct >= 90 {
			status = "critical"
		} else if usedPct >= 80 {
			status = "warning"
		}
		sensors = append(sensors, HardwareSensor{
			Name:   "Root Filesystem (/)",
			Type:   "disk_health",
			Value:  usedPct,
			Unit:   "%",
			Status: status,
		})
	}

	return sensors
}

func parseU64(s string) uint64 {
	v, _ := strconv.ParseUint(strings.TrimSpace(s), 10, 64)
	return v
}

func readGPUs() []GPUStat {
	gpus := make([]GPUStat, 0)
	if bin, err := exec.LookPath("nvidia-smi"); err == nil {
		out, err := exec.Command(
			bin,
			"--query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu",
			"--format=csv,noheader,nounits",
		).Output()
		if err == nil {
			for _, line := range strings.Split(strings.TrimSpace(string(out)), "\n") {
				line = strings.TrimSpace(line)
				if line == "" {
					continue
				}
				parts := strings.Split(line, ",")
				if len(parts) < 6 {
					continue
				}
				idx, _ := strconv.Atoi(strings.TrimSpace(parts[0]))
				util, _ := strconv.ParseFloat(strings.TrimSpace(parts[2]), 64)
				usedMB, _ := strconv.ParseFloat(strings.TrimSpace(parts[3]), 64)
				totalMB, _ := strconv.ParseFloat(strings.TrimSpace(parts[4]), 64)
				temp, _ := strconv.ParseFloat(strings.TrimSpace(parts[5]), 64)
				gpus = append(gpus, GPUStat{
					Index:            idx,
					Name:             strings.TrimSpace(parts[1]),
					Vendor:           "NVIDIA",
					UtilPercent:      round2(util),
					MemoryUsedBytes:  uint64(usedMB * 1024 * 1024),
					MemoryTotalBytes: uint64(totalMB * 1024 * 1024),
					TempCelsius:      round2(temp),
				})
			}
			if len(gpus) > 0 {
				return gpus
			}
		}
	}

	// Fallback: AMD/Intel DRM sysfs counters
	matches, _ := filepath.Glob("/sys/class/drm/card[0-9]*/device/gpu_busy_percent")
	for idx, path := range matches {
		raw, err := os.ReadFile(path)
		if err != nil {
			continue
		}
		util, err := strconv.ParseFloat(strings.TrimSpace(string(raw)), 64)
		if err != nil {
			continue
		}
		devDir := filepath.Dir(path)
		used := parseFileU64(filepath.Join(devDir, "mem_info_vram_used"))
		total := parseFileU64(filepath.Join(devDir, "mem_info_vram_total"))
		gpus = append(gpus, GPUStat{
			Index:            idx,
			Name:             filepath.Base(filepath.Dir(devDir)),
			Vendor:           "DRM",
			UtilPercent:      round2(util),
			MemoryUsedBytes:  used,
			MemoryTotalBytes: total,
		})
	}
	return gpus
}

func parseFileU64(path string) uint64 {
	raw, err := os.ReadFile(path)
	if err != nil {
		return 0
	}
	return parseU64(string(raw))
}
