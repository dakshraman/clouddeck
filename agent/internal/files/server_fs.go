// Full-server filesystem operations for the /v1/fs* endpoints.
// Operations are anchored at "/" (or at filepath.Join(cfg.StateDir, "dryrun-fs")
// when cfg.DryRun is true, or a test serverRoot override) and enforce path
// normalization and safety guards against destructive mutations on "/",
// "/proc", "/sys", and "/dev".
package files

import (
	"archive/tar"
	"archive/zip"
	"compress/gzip"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/audit"
)

// Audit actions for full-server filesystem operations.
const (
	ActionServerWrite    = "file.server.write"
	ActionServerUpload   = "file.server.upload"
	ActionServerMkdir    = "file.server.mkdir"
	ActionServerRename   = "file.server.rename"
	ActionServerDelete   = "file.server.delete"
	ActionServerChmod    = "file.server.chmod"
	ActionServerCopy     = "file.server.copy"
	ActionServerCompress = "file.server.compress"
	ActionServerExtract  = "file.server.extract"
)

// serverRoots holds optional per-Service root overrides for unit tests so
// files.Service in files.go does not need to be modified.
var (
	serverRootsMu sync.RWMutex
	serverRoots   = map[*Service]string{}
)

func setServerRoot(s *Service, root string) {
	serverRootsMu.Lock()
	defer serverRootsMu.Unlock()
	if root == "" {
		delete(serverRoots, s)
	} else {
		serverRoots[s] = filepath.Clean(root)
	}
}

func (s *Service) resolveServerRoot() (string, error) {
	serverRootsMu.RLock()
	override := serverRoots[s]
	serverRootsMu.RUnlock()
	if override != "" {
		return override, nil
	}
	if s.cfg.DryRun {
		base := s.cfg.StateDir
		if base == "" {
			base = filepath.Join(os.TempDir(), "clouddeck")
		}
		root := filepath.Join(base, "dryrun-fs")
		if err := seedDryRunFS(root); err != nil {
			return "", apierr.Internal(fmt.Sprintf("seed dryrun-fs: %v", err))
		}
		return root, nil
	}
	return "/", nil
}

func seedDryRunFS(root string) error {
	dirs := []string{
		"etc/nginx",
		"var/www",
		"var/log",
		"home",
		"opt",
		"tmp",
	}
	for _, d := range dirs {
		if err := os.MkdirAll(filepath.Join(root, filepath.FromSlash(d)), 0o755); err != nil {
			return err
		}
	}
	return nil
}

// normalizeServerPath cleans rawPath into a canonical slash-separated virtual
// server path starting with "/". Relative paths with ".." segments, backslashes,
// null bytes, and overlong paths are rejected.
func normalizeServerPath(rawPath string) (string, error) {
	if len(rawPath) > maxPathLen {
		return "", apierr.BadRequest("invalid_path", fmt.Sprintf("path is longer than %d bytes", maxPathLen))
	}
	if strings.ContainsAny(rawPath, "\x00\\") {
		return "", invalidPath(rawPath)
	}
	if rawPath == "" {
		return "/", nil
	}
	if !strings.HasPrefix(rawPath, "/") {
		for _, seg := range strings.Split(rawPath, "/") {
			if seg == ".." {
				return "", invalidPath(rawPath)
			}
		}
		rawPath = "/" + rawPath
	}
	cleaned := path.Clean(rawPath)
	if !strings.HasPrefix(cleaned, "/") {
		cleaned = "/" + cleaned
	}
	return cleaned, nil
}

func isProtectedKernelPath(virtPath string) bool {
	for _, prefix := range []string{"/proc", "/sys", "/dev"} {
		if virtPath == prefix || strings.HasPrefix(virtPath, prefix+"/") {
			return true
		}
	}
	return false
}

func forbiddenPath(virtPath string) error {
	return apierr.New(http.StatusForbidden, "forbidden_path", fmt.Sprintf("destructive operation not permitted on protected path %q", virtPath))
}

// serverAbs maps a canonical virtual path (e.g. "/etc/nginx") onto the
// configured server root ("/", dryrun-fs, or test override).
func serverAbs(root, virtPath string) (string, error) {
	if root == "/" {
		return filepath.Clean(virtPath), nil
	}
	rel := strings.TrimPrefix(virtPath, "/")
	if rel == "" {
		return root, nil
	}
	abs := filepath.Join(root, filepath.FromSlash(rel))
	if !within(root, abs) {
		return "", invalidPath(virtPath)
	}
	return abs, nil
}

// guardMutation blocks destructive operations on "/", "/proc", "/sys", "/dev"
// (and their subpaths), and ensures symlinks on the target or its existing
// ancestors do not resolve into or out of guarded kernel pseudo-filesystems.
func guardMutation(root, virtPath, abs string) error {
	if virtPath == "/" || isProtectedKernelPath(virtPath) {
		return forbiddenPath(virtPath)
	}
	if err := checkSymlinkTargetSafety(root, virtPath, abs); err != nil {
		return err
	}
	return nil
}

// checkSymlinkTargetSafety walks up to the deepest existing ancestor of abs
// (or abs itself if it exists) and verifies EvalSymlinks does not land in "/",
// "/proc", "/sys", or "/dev".
func checkSymlinkTargetSafety(root, virtPath, abs string) error {
	cur := abs
	for {
		_, err := os.Lstat(cur)
		if err == nil {
			resolved, rerr := filepath.EvalSymlinks(cur)
			if rerr == nil {
				resolvedVirt := toVirtPath(root, resolved)
				if resolvedVirt == "/" && cur == abs {
					return forbiddenPath(virtPath)
				}
				if isProtectedKernelPath(resolvedVirt) {
					return forbiddenPath(virtPath)
				}
			}
			break
		}
		if !errors.Is(err, fs.ErrNotExist) {
			break
		}
		parent := filepath.Dir(cur)
		if parent == cur || (root != "/" && !within(root, parent)) {
			break
		}
		cur = parent
	}
	return nil
}

func toVirtPath(root, abs string) string {
	if root == "/" {
		return filepath.ToSlash(filepath.Clean(abs))
	}
	rel, err := filepath.Rel(root, abs)
	if err != nil || rel == "." {
		return "/"
	}
	return "/" + filepath.ToSlash(rel)
}

func (s *Service) resolveServer(rawPath string) (root, virt, abs string, err error) {
	virt, err = normalizeServerPath(rawPath)
	if err != nil {
		return "", "", "", err
	}
	root, err = s.resolveServerRoot()
	if err != nil {
		return "", "", "", err
	}
	abs, err = serverAbs(root, virt)
	if err != nil {
		return "", "", "", err
	}
	return root, virt, abs, nil
}

// ListServer lists the directory at rawPath ("" or "/" for server root).
func (s *Service) ListServer(rawPath string) (string, []Entry, error) {
	_, virt, abs, err := s.resolveServer(rawPath)
	if err != nil {
		return "", nil, err
	}
	info, err := os.Stat(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", nil, notFoundPath(virt)
		}
		return "", nil, apierr.Internal(fmt.Sprintf("stat %s: %v", abs, err))
	}
	if !info.IsDir() {
		return "", nil, apierr.BadRequest("not_a_directory", fmt.Sprintf("path %q is not a directory", virt))
	}
	dirents, err := os.ReadDir(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", nil, notFoundPath(virt)
		}
		return "", nil, apierr.Internal(fmt.Sprintf("read directory %s: %v", abs, err))
	}
	entries := make([]Entry, 0, len(dirents))
	for _, de := range dirents {
		fi, err := de.Info()
		if err != nil {
			continue
		}
		entries = append(entries, Entry{
			Name:       de.Name(),
			Type:       entryType(de),
			SizeBytes:  fi.Size(),
			ModifiedAt: fi.ModTime().UTC().Truncate(time.Second),
		})
	}
	sortEntries(entries)
	return virt, entries, nil
}

// ReadServer returns the UTF-8 text content of a regular file (up to 2 MiB).
func (s *Service) ReadServer(rawPath string) (ReadResult, error) {
	_, virt, abs, err := s.resolveServer(rawPath)
	if err != nil {
		return ReadResult{}, err
	}
	info, err := os.Stat(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return ReadResult{}, notFoundPath(virt)
		}
		return ReadResult{}, apierr.Internal(fmt.Sprintf("stat %s: %v", abs, err))
	}
	if !info.Mode().IsRegular() {
		return ReadResult{}, apierr.BadRequest("not_a_file", fmt.Sprintf("path %q is not a regular file", virt))
	}
	if info.Size() > maxTextBytes {
		return ReadResult{}, tooLarge(fmt.Sprintf("file is larger than %d bytes", maxTextBytes))
	}
	f, err := os.Open(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return ReadResult{}, notFoundPath(virt)
		}
		return ReadResult{}, apierr.Internal(fmt.Sprintf("open %s: %v", abs, err))
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxTextBytes+1))
	if err != nil {
		return ReadResult{}, apierr.Internal(fmt.Sprintf("read %s: %v", abs, err))
	}
	if len(data) > maxTextBytes {
		return ReadResult{}, tooLarge(fmt.Sprintf("file is larger than %d bytes", maxTextBytes))
	}
	if !utf8.Valid(data) {
		return ReadResult{}, apierr.New(http.StatusUnsupportedMediaType, "not_text", "file is not valid UTF-8 text")
	}
	return ReadResult{Path: virt, Content: string(data), SizeBytes: int64(len(data))}, nil
}

// WriteServer atomically writes UTF-8 text to rawPath, preserving existing
// permissions when overwriting, and audits file.server.write.
func (s *Service) WriteServer(rawPath, content string) (WriteResult, error) {
	root, virt, abs, err := s.resolveServer(rawPath)
	if err != nil {
		return WriteResult{}, err
	}
	params := map[string]any{"path": virt}
	if err := guardMutation(root, virt, abs); err != nil {
		return WriteResult{}, s.reject(ActionServerWrite, params, err)
	}
	if !utf8.ValidString(content) {
		return WriteResult{}, s.reject(ActionServerWrite, params, apierr.BadRequest("invalid_text", "content is not valid UTF-8"))
	}
	if len(content) > maxTextBytes {
		return WriteResult{}, s.reject(ActionServerWrite, params, tooLarge(fmt.Sprintf("content is larger than %d bytes", maxTextBytes)))
	}
	parent := filepath.Dir(abs)
	pInfo, err := os.Stat(parent)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return WriteResult{}, s.reject(ActionServerWrite, params, parentMissing(virt))
		}
		return WriteResult{}, apierr.Internal(fmt.Sprintf("stat parent %s: %v", parent, err))
	}
	if !pInfo.IsDir() {
		return WriteResult{}, s.reject(ActionServerWrite, params, apierr.BadRequest("not_a_directory", fmt.Sprintf("parent of %q is not a directory", virt)))
	}

	mode := fs.FileMode(0o644)
	if fi, err := os.Lstat(abs); err == nil {
		if fi.IsDir() {
			return WriteResult{}, s.reject(ActionServerWrite, params, apierr.Conflict("is_a_directory", fmt.Sprintf("path %q is a directory", virt)))
		}
		if fi.Mode()&fs.ModeSymlink != 0 {
			return WriteResult{}, s.reject(ActionServerWrite, params, invalidSymlink(virt))
		}
		mode = fi.Mode().Perm()
	} else if !errors.Is(err, fs.ErrNotExist) {
		return WriteResult{}, apierr.Internal(fmt.Sprintf("stat %s: %v", abs, err))
	}

	if err := s.audit.Append(audit.Record{Action: ActionServerWrite, Params: params, Result: audit.ResultAccepted}); err != nil {
		return WriteResult{}, apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}

	tmp, err := os.CreateTemp(parent, ".clouddeck-write-*")
	if err != nil {
		return WriteResult{}, apierr.Internal(fmt.Sprintf("create temp file: %v", err))
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			tmp.Close()
			os.Remove(tmpName)
		}
	}()

	if _, err := io.WriteString(tmp, content); err != nil {
		return WriteResult{}, apierr.Internal(fmt.Sprintf("write temp file: %v", err))
	}
	if err := tmp.Chmod(mode); err != nil {
		return WriteResult{}, apierr.Internal(fmt.Sprintf("chmod temp file: %v", err))
	}
	if err := tmp.Close(); err != nil {
		return WriteResult{}, apierr.Internal(fmt.Sprintf("close temp file: %v", err))
	}
	if err := os.Rename(tmpName, abs); err != nil {
		return WriteResult{}, apierr.Internal(fmt.Sprintf("rename temp file to %s: %v", abs, err))
	}
	cleanup = false
	return WriteResult{Path: virt, SizeBytes: int64(len(content))}, nil
}

// MkdirServer creates a directory (and missing parents) at rawPath.
func (s *Service) MkdirServer(rawPath string) (string, error) {
	root, virt, abs, err := s.resolveServer(rawPath)
	if err != nil {
		return "", err
	}
	params := map[string]any{"path": virt}
	if err := guardMutation(root, virt, abs); err != nil {
		return "", s.reject(ActionServerMkdir, params, err)
	}
	if _, err := os.Lstat(abs); err == nil {
		return "", s.reject(ActionServerMkdir, params, apierr.Conflict("exists", fmt.Sprintf("path %q already exists", virt)))
	} else if !errors.Is(err, fs.ErrNotExist) {
		return "", apierr.Internal(fmt.Sprintf("stat %s: %v", abs, err))
	}
	if err := s.audit.Append(audit.Record{Action: ActionServerMkdir, Params: params, Result: audit.ResultAccepted}); err != nil {
		return "", apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return "", apierr.Internal(fmt.Sprintf("create directory %s: %v", abs, err))
	}
	return virt, nil
}

// RenameServer moves fromPath to toPath.
func (s *Service) RenameServer(fromPath, toPath string) (string, string, error) {
	root, fromVirt, fromAbs, err := s.resolveServer(fromPath)
	if err != nil {
		return "", "", err
	}
	_, toVirt, toAbs, err := s.resolveServer(toPath)
	if err != nil {
		return "", "", err
	}
	params := map[string]any{"from": fromVirt, "to": toVirt}
	if err := guardMutation(root, fromVirt, fromAbs); err != nil {
		return "", "", s.reject(ActionServerRename, params, err)
	}
	if err := guardMutation(root, toVirt, toAbs); err != nil {
		return "", "", s.reject(ActionServerRename, params, err)
	}
	if _, err := os.Lstat(fromAbs); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", "", s.reject(ActionServerRename, params, fromMissing(fromVirt))
		}
		return "", "", apierr.Internal(fmt.Sprintf("stat %s: %v", fromAbs, err))
	}
	if _, err := os.Stat(filepath.Dir(toAbs)); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", "", s.reject(ActionServerRename, params, parentMissing(toVirt))
		}
		return "", "", apierr.Internal(fmt.Sprintf("stat parent %s: %v", filepath.Dir(toAbs), err))
	}
	if _, err := os.Lstat(toAbs); err == nil {
		return "", "", s.reject(ActionServerRename, params, apierr.Conflict("to_exists", fmt.Sprintf("path %q already exists", toVirt)))
	} else if !errors.Is(err, fs.ErrNotExist) {
		return "", "", apierr.Internal(fmt.Sprintf("stat %s: %v", toAbs, err))
	}
	if within(fromAbs, toAbs) {
		return "", "", s.reject(ActionServerRename, params, apierr.BadRequest("invalid_path", fmt.Sprintf("cannot move %q inside itself", fromVirt)))
	}
	if err := s.audit.Append(audit.Record{Action: ActionServerRename, Params: params, Result: audit.ResultAccepted}); err != nil {
		return "", "", apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}
	if err := os.Rename(fromAbs, toAbs); err != nil {
		return "", "", apierr.Internal(fmt.Sprintf("rename %s: %v", fromAbs, err))
	}
	return fromVirt, toVirt, nil
}

// DeleteServer removes a file, symlink, or directory. Non-empty directories
// require recursive=true.
func (s *Service) DeleteServer(rawPath string, recursive ...bool) (string, error) {
	rec := len(recursive) > 0 && recursive[0]
	root, virt, abs, err := s.resolveServer(rawPath)
	if err != nil {
		return "", err
	}
	params := map[string]any{"path": virt, "recursive": rec}
	if err := guardMutation(root, virt, abs); err != nil {
		return "", s.reject(ActionServerDelete, params, err)
	}
	info, err := os.Lstat(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", s.reject(ActionServerDelete, params, notFoundPath(virt))
		}
		return "", apierr.Internal(fmt.Sprintf("stat %s: %v", abs, err))
	}
	if info.IsDir() && !rec {
		entries, err := os.ReadDir(abs)
		if err != nil {
			return "", apierr.Internal(fmt.Sprintf("read directory %s: %v", abs, err))
		}
		if len(entries) > 0 {
			return "", s.reject(ActionServerDelete, params, apierr.Conflict("not_empty", fmt.Sprintf("directory %q is not empty", virt)))
		}
	}
	if err := s.audit.Append(audit.Record{Action: ActionServerDelete, Params: params, Result: audit.ResultAccepted}); err != nil {
		return "", apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}
	if info.IsDir() && rec {
		err = os.RemoveAll(abs)
	} else {
		err = os.Remove(abs)
	}
	if err != nil {
		return "", apierr.Internal(fmt.Sprintf("delete %s: %v", abs, err))
	}
	return virt, nil
}

// ChmodServer sets octal permissions on rawPath (and optionally recursively
// on directory trees, skipping symlinks).
func (s *Service) ChmodServer(rawPath, mode string, recursive bool) (string, error) {
	root, virt, abs, err := s.resolveServer(rawPath)
	if err != nil {
		return "", err
	}
	params := map[string]any{"path": virt, "mode": mode, "recursive": recursive}
	if err := guardMutation(root, virt, abs); err != nil {
		return "", s.reject(ActionServerChmod, params, err)
	}
	perm, err := parseChmodMode(mode)
	if err != nil {
		return "", s.reject(ActionServerChmod, params, err)
	}
	info, err := os.Lstat(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", s.reject(ActionServerChmod, params, fileNotFound(virt))
		}
		return "", apierr.Internal(fmt.Sprintf("stat %s: %v", abs, err))
	}
	if info.Mode()&fs.ModeSymlink != 0 {
		return "", s.reject(ActionServerChmod, params, invalidSymlink(virt))
	}
	if err := s.audit.Append(auditAccepted(ActionServerChmod, params)); err != nil {
		return "", apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}
	if recursive && info.IsDir() {
		err = filepath.WalkDir(abs, func(p string, d fs.DirEntry, werr error) error {
			if werr != nil {
				return werr
			}
			if d.Type()&fs.ModeSymlink != 0 {
				return nil
			}
			return os.Chmod(p, perm)
		})
		if err != nil {
			return "", apierr.Internal(fmt.Sprintf("chmod %s: %v", abs, err))
		}
		return virt, nil
	}
	if err := os.Chmod(abs, perm); err != nil {
		return "", apierr.Internal(fmt.Sprintf("chmod %s: %v", abs, err))
	}
	return virt, nil
}

// CopyServer duplicates fromPath -> toPath.
func (s *Service) CopyServer(fromPath, toPath string, overwrite ...bool) (string, string, error) {
	ow := len(overwrite) > 0 && overwrite[0]
	root, fromVirt, fromAbs, err := s.resolveServer(fromPath)
	if err != nil {
		return "", "", err
	}
	_, toVirt, toAbs, err := s.resolveServer(toPath)
	if err != nil {
		return "", "", err
	}
	params := map[string]any{"from": fromVirt, "to": toVirt}
	if ow {
		params["overwrite"] = true
	}
	if err := guardMutation(root, toVirt, toAbs); err != nil {
		return "", "", s.reject(ActionServerCopy, params, err)
	}
	fromInfo, err := os.Lstat(fromAbs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", "", s.reject(ActionServerCopy, params, fileNotFound(fromVirt))
		}
		return "", "", apierr.Internal(fmt.Sprintf("stat %s: %v", fromAbs, err))
	}
	if fromInfo.Mode()&fs.ModeSymlink != 0 {
		return "", "", s.reject(ActionServerCopy, params, invalidSymlink(fromVirt))
	}
	if _, err := os.Stat(filepath.Dir(toAbs)); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", "", s.reject(ActionServerCopy, params, parentMissing(toVirt))
		}
		return "", "", apierr.Internal(fmt.Sprintf("stat parent %s: %v", filepath.Dir(toAbs), err))
	}
	toInfo, err := os.Lstat(toAbs)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return "", "", apierr.Internal(fmt.Sprintf("stat %s: %v", toAbs, err))
	}
	if toInfo != nil && toInfo.Mode()&fs.ModeSymlink != 0 {
		return "", "", s.reject(ActionServerCopy, params, invalidSymlink(toVirt))
	}
	if within(fromAbs, toAbs) {
		return "", "", s.reject(ActionServerCopy, params, apierr.BadRequest("invalid_path", fmt.Sprintf("cannot copy %q into itself", fromVirt)))
	}
	if toInfo != nil && !ow {
		return "", "", s.reject(ActionServerCopy, params, fileExists(toVirt))
	}

	dirs, err := scanTree(fromAbs, &bulkBudget{})
	if err != nil {
		return "", "", s.reject(ActionServerCopy, params, copyScanErr(err))
	}
	if err := s.audit.Append(auditAccepted(ActionServerCopy, params)); err != nil {
		return "", "", apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}
	if toInfo != nil {
		if err := os.RemoveAll(toAbs); err != nil {
			return "", "", apierr.Internal(fmt.Sprintf("remove existing %s: %v", toAbs, err))
		}
	}
	if err := copyTree(fromAbs, toAbs, fromInfo, dirs, &bulkBudget{}); err != nil {
		os.RemoveAll(toAbs)
		return "", "", s.reject(ActionServerCopy, params, copyScanErr(err))
	}
	return fromVirt, toVirt, nil
}

// CompressServer archives paths into destPath using format ("tar.gz" or "zip").
func (s *Service) CompressServer(paths []string, destPath, format string) (string, error) {
	if len(paths) == 0 || len(paths) > maxArchivePaths {
		return "", apierr.BadRequest("invalid_path", fmt.Sprintf("paths must hold between 1 and %d entries", maxArchivePaths))
	}
	root, destVirt, destAbs, err := s.resolveServer(destPath)
	if err != nil {
		return "", err
	}
	params := map[string]any{"paths": paths, "dest": destVirt, "format": format}
	if err := guardMutation(root, destVirt, destAbs); err != nil {
		return "", s.reject(ActionServerCompress, params, err)
	}
	switch format {
	case "tar.gz", "zip":
	default:
		return "", s.reject(ActionServerCompress, params, invalidFormat(format))
	}

	srcs := make([]string, 0, len(paths))
	for _, raw := range paths {
		_, srcVirt, srcAbs, err := s.resolveServer(raw)
		if err != nil {
			return "", s.reject(ActionServerCompress, params, err)
		}
		info, err := os.Lstat(srcAbs)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return "", s.reject(ActionServerCompress, params, fileNotFound(srcVirt))
			}
			return "", apierr.Internal(fmt.Sprintf("stat %s: %v", srcAbs, err))
		}
		if info.Mode()&fs.ModeSymlink != 0 {
			return "", s.reject(ActionServerCompress, params, invalidSymlink(srcVirt))
		}
		srcs = append(srcs, srcAbs)
	}

	if _, err := os.Stat(filepath.Dir(destAbs)); err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", s.reject(ActionServerCompress, params, parentMissing(destVirt))
		}
		return "", apierr.Internal(fmt.Sprintf("stat parent %s: %v", filepath.Dir(destAbs), err))
	}
	if destInfo, err := os.Lstat(destAbs); err == nil {
		if destInfo.Mode()&fs.ModeSymlink != 0 {
			return "", s.reject(ActionServerCompress, params, invalidSymlink(destVirt))
		}
		return "", s.reject(ActionServerCompress, params, fileExists(destVirt))
	} else if !errors.Is(err, fs.ErrNotExist) {
		return "", apierr.Internal(fmt.Sprintf("stat %s: %v", destAbs, err))
	}

	budget := &bulkBudget{}
	for _, abs := range srcs {
		if _, err := scanTree(abs, budget); err != nil {
			return "", s.reject(ActionServerCompress, params, archiveErr(err))
		}
	}
	if err := s.audit.Append(auditAccepted(ActionServerCompress, params)); err != nil {
		return "", apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}
	baseDir := commonParentDir(srcs)
	if err := writeArchive(destAbs, baseDir, srcs, format); err != nil {
		return "", s.reject(ActionServerCompress, params, archiveErr(err))
	}
	return destVirt, nil
}

func commonParentDir(paths []string) string {
	dir := filepath.Dir(paths[0])
	for _, p := range paths[1:] {
		pDir := filepath.Dir(p)
		for !within(dir, pDir) {
			parent := filepath.Dir(dir)
			if parent == dir {
				return dir
			}
			dir = parent
		}
	}
	return dir
}

// ExtractServer unpacks archivePath (".tar.gz", ".tgz", or ".zip") into destDir.
func (s *Service) ExtractServer(archivePath, destDir string) (string, error) {
	root, arcVirt, arcAbs, err := s.resolveServer(archivePath)
	if err != nil {
		return "", err
	}
	_, destVirt, destAbs, err := s.resolveServer(destDir)
	if err != nil {
		return "", err
	}
	params := map[string]any{"archive": arcVirt, "dest": destVirt}
	if err := guardMutation(root, destVirt, destAbs); err != nil {
		return "", s.reject(ActionServerExtract, params, err)
	}
	arcInfo, err := os.Lstat(arcAbs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return "", s.reject(ActionServerExtract, params, fileNotFound(arcVirt))
		}
		return "", apierr.Internal(fmt.Sprintf("stat %s: %v", arcAbs, err))
	}
	if arcInfo.Mode()&fs.ModeSymlink != 0 {
		return "", s.reject(ActionServerExtract, params, invalidSymlink(arcVirt))
	}
	if !arcInfo.Mode().IsRegular() {
		return "", s.reject(ActionServerExtract, params, fileNotFound(arcVirt))
	}
	format, ok := archiveFormat(arcVirt)
	if !ok {
		return "", s.reject(ActionServerExtract, params, invalidArchive(fmt.Sprintf("cannot detect the format of %q; expected .tar.gz, .tgz or .zip", arcVirt)))
	}

	if destInfo, err := os.Lstat(destAbs); err == nil {
		if destInfo.Mode()&fs.ModeSymlink != 0 {
			return "", s.reject(ActionServerExtract, params, invalidSymlink(destVirt))
		}
		if !destInfo.IsDir() {
			return "", s.reject(ActionServerExtract, params, apierr.BadRequest("invalid_path", fmt.Sprintf("extract destination %q is not a directory", destVirt)))
		}
	} else if errors.Is(err, fs.ErrNotExist) {
		if err := os.MkdirAll(destAbs, 0o755); err != nil {
			return "", apierr.Internal(fmt.Sprintf("create destination %s: %v", destAbs, err))
		}
	} else {
		return "", apierr.Internal(fmt.Sprintf("stat %s: %v", destAbs, err))
	}

	f, err := os.Open(arcAbs)
	if err != nil {
		return "", apierr.Internal(fmt.Sprintf("open archive %s: %v", arcAbs, err))
	}
	defer f.Close()

	var extract func() error
	switch format {
	case "zip":
		zr, err := zip.NewReader(f, arcInfo.Size())
		if err != nil {
			return "", s.reject(ActionServerExtract, params, invalidArchive(fmt.Sprintf("invalid zip archive %q: %v", arcVirt, err)))
		}
		if err := validateZip(zr, destAbs, &bulkBudget{}); err != nil {
			return "", s.reject(ActionServerExtract, params, extractErr(err))
		}
		extract = func() error { return extractZip(zr, destAbs, &bulkBudget{}) }
	default:
		extract = func() error {
			gz, err := gzip.NewReader(f)
			if err != nil {
				return err
			}
			defer gz.Close()
			return extractTar(tar.NewReader(gz), destAbs, &bulkBudget{})
		}
	}
	if err := s.audit.Append(auditAccepted(ActionServerExtract, params)); err != nil {
		return "", apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}
	if err := extract(); err != nil {
		return "", s.reject(ActionServerExtract, params, extractErr(err))
	}
	return destVirt, nil
}

// DownloadServer validates a regular file at rawPath and returns its metadata.
func (s *Service) DownloadServer(rawPath string) (Download, error) {
	_, virt, abs, err := s.resolveServer(rawPath)
	if err != nil {
		return Download{}, err
	}
	info, err := os.Stat(abs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return Download{}, notFoundPath(virt)
		}
		return Download{}, apierr.Internal(fmt.Sprintf("stat %s: %v", abs, err))
	}
	if info.IsDir() {
		return Download{}, apierr.New(http.StatusRequestEntityTooLarge, "is_a_directory", fmt.Sprintf("path %q is a directory", virt))
	}
	if !info.Mode().IsRegular() {
		return Download{}, apierr.BadRequest("not_a_file", fmt.Sprintf("path %q is not a regular file", virt))
	}
	return Download{
		Path:       abs,
		Name:       filepath.Base(abs),
		SizeBytes:  info.Size(),
		ModifiedAt: info.ModTime(),
	}, nil
}

// UploadServer streams one multipart file into dirPath.
func (s *Service) UploadServer(dirPath, filename string, r io.Reader, overwrite ...bool) (UploadedFile, error) {
	ow := len(overwrite) > 0 && overwrite[0]
	root, dirVirt, dirAbs, err := s.resolveServer(dirPath)
	if err != nil {
		return UploadedFile{}, err
	}
	name, err := sanitizeName(filename)
	if err != nil {
		return UploadedFile{}, err
	}
	fileVirt := path.Join(dirVirt, name)
	params := map[string]any{"path": fileVirt, "name": name}
	if ow {
		params["overwrite"] = true
	}
	if err := guardMutation(root, dirVirt, dirAbs); err != nil {
		return UploadedFile{}, s.reject(ActionServerUpload, params, err)
	}
	if err := guardMutation(root, fileVirt, filepath.Join(dirAbs, name)); err != nil {
		return UploadedFile{}, s.reject(ActionServerUpload, params, err)
	}
	dirInfo, err := os.Stat(dirAbs)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return UploadedFile{}, s.reject(ActionServerUpload, params, notFoundPath(dirVirt))
		}
		return UploadedFile{}, apierr.Internal(fmt.Sprintf("stat %s: %v", dirAbs, err))
	}
	if !dirInfo.IsDir() {
		return UploadedFile{}, s.reject(ActionServerUpload, params, apierr.BadRequest("not_a_directory", fmt.Sprintf("upload target %q is not a directory", dirVirt)))
	}

	target := filepath.Join(dirAbs, name)
	if fi, err := os.Lstat(target); err == nil {
		switch {
		case fi.Mode()&fs.ModeSymlink != 0:
			return UploadedFile{}, s.reject(ActionServerUpload, params, apierr.Conflict("symlink", fmt.Sprintf("path %q is a symlink", fileVirt)))
		case fi.IsDir():
			return UploadedFile{}, s.reject(ActionServerUpload, params, apierr.Conflict("is_a_directory", fmt.Sprintf("path %q is a directory", fileVirt)))
		case !ow:
			return UploadedFile{}, s.reject(ActionServerUpload, params, apierr.Conflict("exists", fmt.Sprintf("file %q already exists", fileVirt)))
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return UploadedFile{}, apierr.Internal(fmt.Sprintf("stat %s: %v", target, err))
	}

	if err := s.audit.Append(audit.Record{Action: ActionServerUpload, Params: params, Result: audit.ResultAccepted}); err != nil {
		return UploadedFile{}, apierr.Internal(fmt.Sprintf("write audit log: %v", err))
	}

	tmp, err := os.CreateTemp(dirAbs, ".clouddeck-upload-*")
	if err != nil {
		return UploadedFile{}, apierr.Internal(fmt.Sprintf("create upload file: %v", err))
	}
	tmpName := tmp.Name()
	n, err := io.CopyN(tmp, r, maxUploadBytes+1)
	if err == nil {
		tmp.Close()
		os.Remove(tmpName)
		return UploadedFile{}, s.reject(ActionServerUpload, params, tooLarge(fmt.Sprintf("file is larger than %d bytes", maxUploadBytes)))
	}
	if !errors.Is(err, io.EOF) {
		tmp.Close()
		os.Remove(tmpName)
		return UploadedFile{}, apierr.Internal(fmt.Sprintf("write upload %q: %v", name, err))
	}
	if err := tmp.Chmod(0o644); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return UploadedFile{}, apierr.Internal(fmt.Sprintf("chmod upload %q: %v", name, err))
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return UploadedFile{}, apierr.Internal(fmt.Sprintf("close upload %q: %v", name, err))
	}
	if err := os.Rename(tmpName, target); err != nil {
		os.Remove(tmpName)
		return UploadedFile{}, apierr.Internal(fmt.Sprintf("store upload %q: %v", name, err))
	}
	return UploadedFile{Name: name, SizeBytes: n}, nil
}
