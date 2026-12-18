package monitoring

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"

	"clouddeck/agent/internal/apierr"
)

// SwapDevice describes an active Linux swap device or file.
type SwapDevice struct {
	Name string `json:"name"`
	Type string `json:"type"`
	Size string `json:"size"`
	Used string `json:"used"`
}

// MemoryOptStatus reports host swap, ZRAM, swappiness, and cgroup v2 readiness.
type MemoryOptStatus struct {
	Swappiness      int          `json:"swappiness"`
	CgroupV2        bool         `json:"cgroupV2"`
	ZramEnabled     bool         `json:"zramEnabled"`
	ZramSizeMB      uint64       `json:"zramSizeMb"`
	SwapTotalBytes  uint64       `json:"swapTotalBytes"`
	SwapUsedBytes   uint64       `json:"swapUsedBytes"`
	SwapDevices     []SwapDevice `json:"swapDevices"`
	SystemdRun      bool         `json:"systemdRun"`
	Recommendations []string     `json:"recommendations"`
}

// MemoryOptRequest configures swappiness, ZRAM, swapfile, or cgroup v2 unit limits.
type MemoryOptRequest struct {
	Action        string `json:"action"` // "swappiness" | "zram" | "swapfile" | "cgroup_limit"
	Swappiness    int    `json:"swappiness,omitempty"`
	ZramSizeMB    uint64 `json:"zramSizeMb,omitempty"`
	SwapSizeGB    int    `json:"swapSizeGb,omitempty"`
	ServiceName   string `json:"serviceName,omitempty"`
	MemoryHigh    string `json:"memoryHigh,omitempty"`
	MemoryMax     string `json:"memoryMax,omitempty"`
	MemorySwapMax string `json:"memorySwapMax,omitempty"`
}

// MemoryOptResult is returned after applying a memory optimization action.
type MemoryOptResult struct {
	Success bool            `json:"success"`
	Message string          `json:"message"`
	Command string          `json:"command,omitempty"`
	Status  MemoryOptStatus `json:"status"`
}

// GetMemoryOptStatus inspects current swappiness, ZRAM, swap devices, and cgroup v2 support.
func (s *Service) GetMemoryOptStatus(ctx context.Context) MemoryOptStatus {
	if s.cfg.DryRun {
		return MemoryOptStatus{
			Swappiness:     60,
			CgroupV2:       true,
			ZramEnabled:    true,
			ZramSizeMB:     512,
			SwapTotalBytes: 2 * 1024 * 1024 * 1024,
			SwapUsedBytes:  192 * 1024 * 1024,
			SwapDevices: []SwapDevice{
				{Name: "/dev/zram0", Type: "partition", Size: "512M", Used: "48M"},
				{Name: "/swapfile", Type: "file", Size: "2G", Used: "144M"},
			},
			SystemdRun: true,
			Recommendations: []string{
				"ZRAM compressed swap is active (512 MB).",
				"cgroups v2 is active — use systemd-run --user --scope to cap MCP/worker RAM and offload idle pages to swap.",
			},
		}
	}

	st := MemoryOptStatus{
		Swappiness:  readSwappiness(),
		CgroupV2:    fileExists("/sys/fs/cgroup/cgroup.controllers"),
		SwapDevices: readSwapDevices(),
	}
	if _, err := exec.LookPath("systemd-run"); err == nil {
		st.SystemdRun = true
	}

	snap := s.Snapshot(ctx, "1h")
	st.SwapTotalBytes = snap.Memory.SwapTotalBytes
	st.SwapUsedBytes = snap.Memory.SwapUsedBytes

	for _, d := range st.SwapDevices {
		if strings.Contains(d.Name, "zram") {
			st.ZramEnabled = true
		}
	}
	if raw, err := os.ReadFile("/sys/block/zram0/disksize"); err == nil {
		if bytes, err := strconv.ParseUint(strings.TrimSpace(string(raw)), 10, 64); err == nil && bytes > 0 {
			st.ZramEnabled = true
			st.ZramSizeMB = bytes / (1024 * 1024)
		}
	}

	if st.Swappiness < 60 {
		st.Recommendations = append(st.Recommendations, fmt.Sprintf("vm.swappiness is %d; raising it to 80–100 encourages idle MCP/worker memory to page to swap.", st.Swappiness))
	}
	if !st.ZramEnabled {
		st.Recommendations = append(st.Recommendations, "Enable ZRAM compressed memory to keep active compressed pages in RAM with minimal latency.")
	}
	if st.SwapTotalBytes == 0 {
		st.Recommendations = append(st.Recommendations, "No disk swap detected; add a 2 GB SSD swapfile so cgroup MemoryHigh can reclaim inactive pages.")
	}
	if len(st.Recommendations) == 0 {
		st.Recommendations = append(st.Recommendations, "Swap, ZRAM, and cgroups v2 are configured cleanly.")
	}
	return st
}

// ApplyMemoryOpt applies swappiness, ZRAM, swapfile, or systemd cgroup v2 limits.
func (s *Service) ApplyMemoryOpt(ctx context.Context, req MemoryOptRequest) (MemoryOptResult, error) {
	action := strings.ToLower(strings.TrimSpace(req.Action))
	if action == "" {
		return MemoryOptResult{}, apierr.BadRequest("invalid_action", "action is required")
	}

	if s.cfg.DryRun {
		st := s.GetMemoryOptStatus(ctx)
		switch action {
		case "swappiness":
			if req.Swappiness < 0 || req.Swappiness > 200 {
				return MemoryOptResult{}, apierr.BadRequest("invalid_swappiness", "swappiness must be between 0 and 200")
			}
			st.Swappiness = req.Swappiness
			return MemoryOptResult{Success: true, Message: fmt.Sprintf("Set vm.swappiness=%d (dry-run).", req.Swappiness), Status: st}, nil
		case "zram":
			mb := req.ZramSizeMB
			if mb == 0 {
				mb = 512
			}
			st.ZramEnabled = true
			st.ZramSizeMB = mb
			return MemoryOptResult{Success: true, Message: fmt.Sprintf("Enabled ZRAM (%d MB, dry-run).", mb), Status: st}, nil
		case "swapfile":
			gb := req.SwapSizeGB
			if gb <= 0 {
				gb = 2
			}
			st.SwapTotalBytes = uint64(gb) * 1024 * 1024 * 1024
			return MemoryOptResult{Success: true, Message: fmt.Sprintf("Configured %d GB /swapfile (dry-run).", gb), Status: st}, nil
		case "cgroup_limit":
			cmdStr := BuildCgroupRunCommand(req.ServiceName, req.MemoryHigh, req.MemoryMax, req.MemorySwapMax)
			return MemoryOptResult{Success: true, Message: "Generated cgroup v2 systemd-run limit command.", Command: cmdStr, Status: st}, nil
		default:
			return MemoryOptResult{}, apierr.BadRequest("invalid_action", "unknown memory optimization action")
		}
	}

	if runtime.GOOS != "linux" {
		return MemoryOptResult{}, apierr.BadRequest("unsupported_os", "memory/swap optimization is only supported on Linux")
	}

	switch action {
	case "swappiness":
		if req.Swappiness < 0 || req.Swappiness > 200 {
			return MemoryOptResult{}, apierr.BadRequest("invalid_swappiness", "swappiness must be between 0 and 200")
		}
		if out, err := exec.CommandContext(ctx, "sysctl", "-w", fmt.Sprintf("vm.swappiness=%d", req.Swappiness)).CombinedOutput(); err != nil {
			return MemoryOptResult{}, fmt.Errorf("sysctl vm.swappiness: %w: %s", err, strings.TrimSpace(string(out)))
		}
		_ = os.WriteFile("/etc/sysctl.d/99-clouddeck-swap.conf", []byte(fmt.Sprintf("vm.swappiness = %d\n", req.Swappiness)), 0o644)
		return MemoryOptResult{
			Success: true,
			Message: fmt.Sprintf("Updated vm.swappiness=%d and persisted /etc/sysctl.d/99-clouddeck-swap.conf.", req.Swappiness),
			Status:  s.GetMemoryOptStatus(ctx),
		}, nil

	case "zram":
		mb := req.ZramSizeMB
		if mb < 64 {
			mb = 512
		}
		_ = exec.CommandContext(ctx, "modprobe", "zram").Run()
		script := fmt.Sprintf(`set -e
if [ -e /dev/zram0 ]; then swapoff /dev/zram0 2>/dev/null || true; fi
if command -v zramctl >/dev/null 2>&1; then
  dev=$(zramctl --find --size %dM --algorithm zstd 2>/dev/null || zramctl --find --size %dM)
  mkswap "$dev" >/dev/null
  swapon -p 100 "$dev"
else
  echo 1 > /sys/block/zram0/reset 2>/dev/null || true
  echo $((%d * 1024 * 1024)) > /sys/block/zram0/disksize
  mkswap /dev/zram0 >/dev/null
  swapon -p 100 /dev/zram0
fi`, mb, mb, mb)
		if out, err := exec.CommandContext(ctx, "sh", "-c", script).CombinedOutput(); err != nil {
			return MemoryOptResult{}, fmt.Errorf("enable zram: %w: %s", err, strings.TrimSpace(string(out)))
		}
		return MemoryOptResult{
			Success: true,
			Message: fmt.Sprintf("Enabled %d MB ZRAM compressed swap (priority 100).", mb),
			Status:  s.GetMemoryOptStatus(ctx),
		}, nil

	case "swapfile":
		gb := req.SwapSizeGB
		if gb < 1 || gb > 32 {
			return MemoryOptResult{}, apierr.BadRequest("invalid_size", "swapSizeGb must be between 1 and 32")
		}
		script := fmt.Sprintf(`set -e
swapoff /swapfile 2>/dev/null || true
fallocate -l %dG /swapfile 2>/dev/null || dd if=/dev/zero of=/swapfile bs=1M count=%d status=none
chmod 600 /swapfile
mkswap /swapfile >/dev/null
swapon /swapfile
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab`, gb, gb*1024)
		if out, err := exec.CommandContext(ctx, "sh", "-c", script).CombinedOutput(); err != nil {
			return MemoryOptResult{}, fmt.Errorf("configure swapfile: %w: %s", err, strings.TrimSpace(string(out)))
		}
		return MemoryOptResult{
			Success: true,
			Message: fmt.Sprintf("Created and enabled %d GB /swapfile.", gb),
			Status:  s.GetMemoryOptStatus(ctx),
		}, nil

	case "cgroup_limit":
		cmdStr := BuildCgroupRunCommand(req.ServiceName, req.MemoryHigh, req.MemoryMax, req.MemorySwapMax)
		return MemoryOptResult{
			Success: true,
			Message: "Generated cgroup v2 systemd-run command.",
			Command: cmdStr,
			Status:  s.GetMemoryOptStatus(ctx),
		}, nil

	default:
		return MemoryOptResult{}, apierr.BadRequest("invalid_action", "unknown memory optimization action")
	}
}

// BuildCgroupRunCommand formats a safe systemd-run cgroup v2 invocation for MCP servers or workers.
func BuildCgroupRunCommand(cmdName, memHigh, memMax, swapMax string) string {
	name := strings.TrimSpace(cmdName)
	if name == "" {
		name = "codebase-memory-mcp"
	}
	high := strings.TrimSpace(memHigh)
	if high == "" {
		high = "128M"
	}
	max := strings.TrimSpace(memMax)
	if max == "" {
		max = "256M"
	}
	swap := strings.TrimSpace(swapMax)
	if swap == "" {
		swap = "2G"
	}
	return fmt.Sprintf("systemd-run --user --scope -p MemoryHigh=%s -p MemoryMax=%s -p MemorySwapMax=%s %s", high, max, swap, name)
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

func readSwapDevices() []SwapDevice {
	raw, err := os.ReadFile("/proc/swaps")
	if err != nil {
		return nil
	}
	lines := strings.Split(strings.TrimSpace(string(raw)), "\n")
	var out []SwapDevice
	for idx, line := range lines {
		if idx == 0 {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		sizeKB, _ := strconv.ParseUint(fields[2], 10, 64)
		usedKB, _ := strconv.ParseUint(fields[3], 10, 64)
		out = append(out, SwapDevice{
			Name: filepath.Clean(fields[0]),
			Type: fields[1],
			Size: formatKB(sizeKB),
			Used: formatKB(usedKB),
		})
	}
	return out
}

func formatKB(kb uint64) string {
	if kb >= 1024*1024 {
		return fmt.Sprintf("%.1fG", float64(kb)/(1024*1024))
	}
	if kb >= 1024 {
		return fmt.Sprintf("%dM", kb/1024)
	}
	return fmt.Sprintf("%dK", kb)
}

func fileExists(path string) bool {
	_, err := os.Stat(path)
	return err == nil
}
