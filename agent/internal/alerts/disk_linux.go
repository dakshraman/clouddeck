//go:build linux

package alerts

import "syscall"

// rootDiskUsage returns (usedPercent, totalBytes, usedBytes, err) for "/".
func rootDiskUsage() (float64, uint64, uint64, error) {
	var stat syscall.Statfs_t
	if err := syscall.Statfs("/", &stat); err != nil {
		return 0, 0, 0, err
	}
	total := uint64(stat.Blocks) * uint64(stat.Bsize)
	if total == 0 {
		return 0, 0, 0, nil
	}
	avail := uint64(stat.Bavail) * uint64(stat.Bsize)
	if avail > total {
		avail = total
	}
	used := total - avail
	pct := float64(used) / float64(total) * 100
	return pct, total, used, nil
}
