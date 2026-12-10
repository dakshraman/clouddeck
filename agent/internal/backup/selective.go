package backup

import (
	"archive/zip"
	"context"
	"fmt"
	"io"
	stdlog "log"
	"os"
	"path/filepath"
	"strings"

	"clouddeck/agent/internal/apierr"
	"clouddeck/agent/internal/store"
	"clouddeck/agent/internal/tasks"
)

// RestoreMode constants for selective backup restoration.
const (
	RestoreModeAll      = "all"
	RestoreModeWebroot  = "webroot"
	RestoreModeDatabase = "database"
)

// ArchiveEntry describes a single entry inside a .zip backup archive.
type ArchiveEntry struct {
	Path  string `json:"path"`
	Size  int64  `json:"size"`
	IsDir bool   `json:"isDir"`
}

// InspectArchive lists the entries inside a .zip backup archive.
// Errors: 400 invalid_id / unsupported_archive, 404 backup_not_found.
func (s *Service) InspectArchive(id string) ([]ArchiveEntry, error) {
	archive, err := s.Get(id)
	if err != nil {
		return nil, err
	}
	if !strings.HasSuffix(archive.ID, ".zip") {
		return nil, apierr.BadRequest("unsupported_archive", "only .zip archives can be inspected")
	}

	archivePath := filepath.Join(s.cfg.BackupDir, archive.ID)
	zr, err := zip.OpenReader(archivePath)
	if err != nil {
		return nil, apierr.BadRequest("invalid_archive", fmt.Sprintf("open zip archive: %v", err))
	}
	defer zr.Close()

	entries := make([]ArchiveEntry, 0, len(zr.File))
	for _, zf := range zr.File {
		entries = append(entries, ArchiveEntry{
			Path:  zf.Name,
			Size:  int64(zf.UncompressedSize64),
			IsDir: zf.FileInfo().IsDir(),
		})
	}
	return entries, nil
}

// RestoreSelective validates the archive and restore mode synchronously and
// starts a backup.restore task. Supported modes: "all" (default), "webroot",
// and "database".
func (s *Service) RestoreSelective(ctx context.Context, id, mode string) (store.Task, error) {
	if s.cfg.DryRun {
		return store.Task{}, dryRunErr()
	}

	mode = strings.ToLower(strings.TrimSpace(mode))
	if mode == "" {
		mode = RestoreModeAll
	}
	switch mode {
	case RestoreModeAll, RestoreModeWebroot, RestoreModeDatabase:
	default:
		return store.Task{}, apierr.BadRequest("invalid_request", fmt.Sprintf("invalid restore mode %q (expected all, webroot, or database)", mode))
	}

	archive, err := s.Get(id)
	if err != nil {
		return store.Task{}, err
	}
	archivePath := filepath.Join(s.cfg.BackupDir, archive.ID)
	if err := verifyChecksum(archivePath); err != nil {
		return store.Task{}, err
	}

	var run tasks.RunFunc
	switch archive.Kind {
	case KindSite:
		if mode == RestoreModeDatabase {
			if !strings.HasSuffix(archive.ID, ".zip") {
				return store.Task{}, apierr.BadRequest("invalid_mode", "database selective restore requires a .zip archive")
			}
			sqlEntry, err := findSQLInZip(archivePath)
			if err != nil {
				return store.Task{}, err
			}
			dbHint := strings.TrimSuffix(filepath.Base(sqlEntry), filepath.Ext(sqlEntry))
			dbName, err := s.findDatabase(ctx, dbHint)
			if err != nil {
				return store.Task{}, err
			}
			run = func(ctx context.Context, log tasks.LogFunc) error {
				log("info", fmt.Sprintf("selectively restoring database %q from %s", dbName, archive.ID))
				return s.restoreDatabaseZip(ctx, archivePath, dbName, log)
			}
		} else {
			site, err := s.sites.Get(archive.Source)
			if err != nil {
				return store.Task{}, err
			}
			skipRootSQL := mode == RestoreModeWebroot
			run = func(ctx context.Context, log tasks.LogFunc) error {
				if skipRootSQL {
					log("info", fmt.Sprintf("selectively restoring webroot from %s into %s", archive.ID, site.Root))
				} else {
					log("info", fmt.Sprintf("restoring archive %s into %s", archive.ID, site.Root))
				}
				if strings.HasSuffix(archive.ID, ".zip") {
					return restoreSiteZipFiltered(archivePath, site.Root, log, skipRootSQL)
				}
				return restoreSiteArchive(archivePath, site.Root, log)
			}
		}
	case KindDatabase:
		if mode == RestoreModeWebroot {
			return store.Task{}, apierr.BadRequest("invalid_mode", "cannot restore webroot from a database archive")
		}
		name, err := s.findDatabase(ctx, archive.Source)
		if err != nil {
			return store.Task{}, err
		}
		run = func(ctx context.Context, log tasks.LogFunc) error {
			if strings.HasSuffix(archive.ID, ".zip") {
				return s.restoreDatabaseZip(ctx, archivePath, name, log)
			}
			return s.restoreDatabase(ctx, archivePath, name, log)
		}
	default:
		return store.Task{}, apierr.BadRequest("invalid_id", fmt.Sprintf("invalid backup id %q", id))
	}

	task, err := s.eng.Create(TaskRestore, archive.Source, run)
	if err != nil {
		return store.Task{}, apierr.Internal(fmt.Sprintf("start task: %v", err))
	}
	return task, nil
}

// findSQLInZip returns the path of the first .sql entry inside a .zip archive.
func findSQLInZip(archivePath string) (string, error) {
	zr, err := zip.OpenReader(archivePath)
	if err != nil {
		return "", apierr.BadRequest("invalid_archive", fmt.Sprintf("open zip archive: %v", err))
	}
	defer zr.Close()

	for _, f := range zr.File {
		if !f.FileInfo().IsDir() && strings.HasSuffix(strings.ToLower(f.Name), ".sql") {
			return f.Name, nil
		}
	}
	return "", apierr.BadRequest("no_database_dump", fmt.Sprintf("archive %s does not contain a .sql database dump", filepath.Base(archivePath)))
}

// restoreSiteZipFiltered extracts the zip archive at archivePath into root.
// When skipRootSQL is true, top-level .sql files are skipped so selective
// webroot restores do not write database dumps into the webroot.
func restoreSiteZipFiltered(archivePath, root string, log tasks.LogFunc, skipRootSQL bool) error {
	zr, err := zip.OpenReader(archivePath)
	if err != nil {
		return fmt.Errorf("open zip archive: %w", err)
	}
	defer zr.Close()

	if err := os.MkdirAll(root, 0o755); err != nil {
		return fmt.Errorf("create webroot %s: %w", root, err)
	}
	root = filepath.Clean(root)

	files, skipped := 0, 0
	var written int64
	for _, zf := range zr.File {
		rel, err := safeEntryPath(zf.Name)
		if err != nil {
			return err
		}
		if skipRootSQL && !strings.Contains(rel, "/") && strings.HasSuffix(strings.ToLower(rel), ".sql") {
			continue
		}
		target := filepath.Join(root, filepath.FromSlash(rel))
		if !withinRoot(root, target) {
			return fmt.Errorf("zip entry %q escapes the webroot", zf.Name)
		}
		info := zf.FileInfo()
		if info.IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return fmt.Errorf("create directory %s: %w", target, err)
			}
			continue
		}
		if !info.Mode().IsRegular() {
			log("warn", fmt.Sprintf("skipped unsupported zip entry %q", zf.Name))
			skipped++
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return fmt.Errorf("create directory %s: %w", filepath.Dir(target), err)
		}
		mode := info.Mode().Perm()
		if mode == 0 {
			mode = 0o644
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
		if err != nil {
			return fmt.Errorf("create file %s: %w", target, err)
		}
		rc, err := zf.Open()
		if err != nil {
			out.Close()
			return fmt.Errorf("open zip entry %s: %w", zf.Name, err)
		}
		n, copyErr := io.Copy(out, rc)
		rcCloseErr := rc.Close()
		outCloseErr := out.Close()
		if copyErr != nil {
			return fmt.Errorf("write file %s: %w", target, copyErr)
		}
		if rcCloseErr != nil {
			return fmt.Errorf("close zip entry %s: %w", zf.Name, rcCloseErr)
		}
		if outCloseErr != nil {
			return fmt.Errorf("close file %s: %w", target, outCloseErr)
		}
		files++
		written += n
	}
	log("info", fmt.Sprintf("restored %d files (%d bytes)", files, written))
	if skipped > 0 {
		log("warn", fmt.Sprintf("skipped %d unsupported entries", skipped))
	}
	return nil
}

// uploadArchiveToDestinations replicates a local backup archive to every
// configured S3-compatible destination. Errors are logged rather than failing
// the local backup task.
func (s *Service) uploadArchiveToDestinations(ctx context.Context, archivePath string) {
	dests, err := s.readDestinations()
	if err != nil {
		stdlog.Printf("backup: read s3 destinations for offsite replication: %v", err)
		return
	}
	for _, dest := range dests {
		if err := s.UploadToS3(ctx, archivePath, dest); err != nil {
			stdlog.Printf("backup: s3 offsite upload %s -> %q: %v", filepath.Base(archivePath), dest.Name, err)
			continue
		}
		stdlog.Printf("backup: replicated %s to S3 destination %q (%s/%s)", filepath.Base(archivePath), dest.Name, dest.Provider, dest.Bucket)
	}
}
