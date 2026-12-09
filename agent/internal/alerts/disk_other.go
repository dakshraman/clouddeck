//go:build !linux

package alerts

// rootDiskUsage is a no-op stub on non-Linux platforms without syscall.Statfs.
func rootDiskUsage() (float64, uint64, uint64, error) {
	return 0, 0, 0, nil
}
