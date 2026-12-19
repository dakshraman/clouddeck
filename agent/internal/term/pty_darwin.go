//go:build darwin

package term

import (
	"bytes"
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"unsafe"
)

// Darwin ioctl requests from <sys/ttycom.h> used to allocate and configure a PTY.
const (
	ioctlTIOCPTYGRANT = 0x20007454 // grantpt(3)
	ioctlTIOCPTYGNAME = 0x40807453 // ptsname(3), 128-byte buffer
	ioctlTIOCPTYUNLK  = 0x20007452 // unlockpt(3)
	ioctlTIOCSWINSZ   = 0x80087467 // set window size
)

// winsize mirrors struct winsize from <sys/ttycom.h>.
type winsize struct {
	Row    uint16
	Col    uint16
	Xpixel uint16
	Ypixel uint16
}

// openPTY allocates a Darwin pseudo-terminal pair via /dev/ptmx using
// TIOCPTYGRANT, TIOCPTYUNLK, and TIOCPTYGNAME, then opens the slave device.
func openPTY() (*os.File, *os.File, error) {
	master, err := os.OpenFile("/dev/ptmx", os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		return nil, nil, fmt.Errorf("open /dev/ptmx: %w", err)
	}

	if err := ioctl(master.Fd(), ioctlTIOCPTYGRANT, nil); err != nil {
		master.Close()
		return nil, nil, fmt.Errorf("grantpt: %w", err)
	}
	if err := ioctl(master.Fd(), ioctlTIOCPTYUNLK, nil); err != nil {
		master.Close()
		return nil, nil, fmt.Errorf("unlockpt: %w", err)
	}

	var nameBuf [128]byte
	if err := ioctl(master.Fd(), ioctlTIOCPTYGNAME, unsafe.Pointer(&nameBuf[0])); err != nil {
		master.Close()
		return nil, nil, fmt.Errorf("ptsname: %w", err)
	}
	slavePath := string(nameBuf[:bytes.IndexByte(nameBuf[:], 0)])
	if slavePath == "" {
		master.Close()
		return nil, nil, fmt.Errorf("ptsname: empty slave path")
	}

	slave, err := os.OpenFile(slavePath, os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		master.Close()
		return nil, nil, fmt.Errorf("open %s: %w", slavePath, err)
	}
	return master, slave, nil
}

// setWinsize applies cols x rows to the terminal behind fd.
func setWinsize(fd uintptr, cols, rows int) error {
	ws := winsize{Row: uint16(rows), Col: uint16(cols)}
	return ioctl(fd, ioctlTIOCSWINSZ, unsafe.Pointer(&ws))
}

// ioctl performs one SYS_IOCTL call with arg as the request argument.
func ioctl(fd, req uintptr, arg unsafe.Pointer) error {
	if _, _, errno := syscall.Syscall(syscall.SYS_IOCTL, fd, req, uintptr(arg)); errno != 0 {
		return errno
	}
	return nil
}

// termSysProcAttr puts the shell in its own session with the PTY slave
// (fd 0) as its controlling terminal, optionally dropping to another user.
func termSysProcAttr(uid, gid int, switchUser bool) *syscall.SysProcAttr {
	attr := &syscall.SysProcAttr{
		Setsid:  true,
		Setctty: true,
		Ctty:    0,
	}
	if switchUser {
		attr.Credential = &syscall.Credential{Uid: uint32(uid), Gid: uint32(gid)}
	}
	return attr
}

// killProcess SIGKILLs the shell's whole process group so spawned children
// release the PTY as well.
func killProcess(cmd *exec.Cmd) {
	if cmd == nil || cmd.Process == nil {
		return
	}
	if err := syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL); err != nil {
		_ = cmd.Process.Kill()
	}
}
