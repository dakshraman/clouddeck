package backup

import (
	"archive/tar"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"clouddeck/agent/internal/apierr"
)

const (
	// IncrementalManifestVersion is the current schema version for incremental manifests.
	IncrementalManifestVersion = 1

	// IncrementalKindFull identifies a full baseline backup in a chain.
	IncrementalKindFull = "full"

	// IncrementalKindIncremental identifies an incremental delta backup in a chain.
	IncrementalKindIncremental = "incremental"

	incrementalSubdir = "incremental"
)

var chainIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,127}$`)

// FileManifestEntry describes one file's state in an incremental manifest.
type FileManifestEntry struct {
	SHA256  string `json:"sha256,omitempty"`
	Size    int64  `json:"size"`
	Deleted bool   `json:"deleted,omitempty"`
}

// IncrementalManifest records metadata, file states, and archive integrity for one
// backup point in an incremental chain.
type IncrementalManifest struct {
	Version         int                          `json:"version"`
	BackupID        string                       `json:"backupId"`
	ChainID         string                       `json:"chainId"`
	ParentID        string                       `json:"parentId,omitempty"`
	TargetName      string                       `json:"targetName"`
	Kind            string                       `json:"kind"`
	CreatedAt       time.Time                    `json:"createdAt"`
	Files           map[string]FileManifestEntry `json:"files"`
	ArchiveFile     string                       `json:"archiveFile"`
	ArchiveChecksum string                       `json:"archiveChecksum"`
	ArchiveBytes    int64                        `json:"archiveBytes"`
	DurationMs      int64                        `json:"durationMs"`
}

// ChainVerificationResult summarizes the integrity check of a backup chain.
type ChainVerificationResult struct {
	ChainID      string   `json:"chainId"`
	Valid        bool     `json:"valid"`
	CheckedCount int      `json:"checkedCount"`
	Issues       []string `json:"issues,omitempty"`
}

// RestoreConflict describes a target file that will be overwritten or deleted during restore.
type RestoreConflict struct {
	Path   string `json:"path"`
	Action string `json:"action"` // "overwrite" or "delete"
}

// IncrementalRestoreResult summarizes a dry-run or applied incremental restore.
type IncrementalRestoreResult struct {
	ChainID       string            `json:"chainId"`
	BackupID      string            `json:"backupId"`
	DryRun        bool              `json:"dryRun"`
	Applied       bool              `json:"applied"`
	Verified      bool              `json:"verified"`
	AddedCount    int               `json:"addedCount"`
	UpdatedCount  int               `json:"updatedCount"`
	DeletedCount  int               `json:"deletedCount"`
	RestoredFiles int               `json:"restoredFiles"`
	Conflicts     []RestoreConflict `json:"conflicts,omitempty"`
	DurationMs    int64             `json:"durationMs"`
}

// IncrementalPruneResult summarizes chain-aware pruning of an incremental chain.
type IncrementalPruneResult struct {
	ChainID       string   `json:"chainId"`
	KeepLast      int      `json:"keepLast"`
	PrunedIDs     []string `json:"prunedIds,omitempty"`
	RetainedIDs   []string `json:"retainedIds"`
	Consolidated  bool     `json:"consolidated"`
	NewBaselineID string   `json:"newBaselineId,omitempty"`
}

// IncrementalChainSummary describes one chain and its restore points for API listing.
type IncrementalChainSummary struct {
	ChainID      string                `json:"chainId"`
	TargetName   string                `json:"targetName"`
	TotalBytes   int64                 `json:"totalBytes"`
	RestoreCount int                   `json:"restoreCount"`
	LatestAt     time.Time             `json:"latestAt"`
	Manifests    []IncrementalManifest `json:"manifests"`
}

func (s *Service) incrementalDir() string {
	return filepath.Join(s.cfg.BackupDir, incrementalSubdir)
}

func (s *Service) chainDir(chainID string) string {
	return filepath.Join(s.incrementalDir(), chainID)
}

// sanitizeChainID normalizes a targetName into a safe filesystem chain identifier.
func sanitizeChainID(targetName string) (string, error) {
	trimmed := strings.TrimSpace(strings.ToLower(targetName))
	if trimmed == "" {
		return "", apierr.BadRequest("invalid_request", "targetName is required")
	}
	var b strings.Builder
	for _, r := range trimmed {
		switch {
		case (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') || r == '.' || r == '_' || r == '-':
			b.WriteRune(r)
		default:
			b.WriteByte('-')
		}
	}
	id := strings.Trim(b.String(), ".-_")
	if id == "" || !chainIDRe.MatchString(id) || strings.Contains(id, "..") {
		return "", apierr.BadRequest("invalid_request", "invalid targetName for incremental chain")
	}
	return id, nil
}

// CreateIncrementalBackup creates a full baseline backup if no chain exists for
// targetName, or an incremental delta backup containing only added/changed files
// and deletion tombstones.
func (s *Service) CreateIncrementalBackup(ctx context.Context, sourceDir, targetName string) (IncrementalManifest, error) {
	if s.cfg.DryRun {
		return IncrementalManifest{}, dryRunErr()
	}
	if err := ctx.Err(); err != nil {
		return IncrementalManifest{}, err
	}
	start := time.Now()

	cleanSource := filepath.Clean(sourceDir)
	info, err := os.Stat(cleanSource)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return IncrementalManifest{}, apierr.NotFound("source_not_found", fmt.Sprintf("source directory %q not found", cleanSource))
		}
		return IncrementalManifest{}, apierr.Internal("stat source directory: " + err.Error())
	}
	if !info.IsDir() {
		return IncrementalManifest{}, apierr.BadRequest("invalid_request", "sourceDir must be a directory")
	}

	chainID, err := sanitizeChainID(targetName)
	if err != nil {
		return IncrementalManifest{}, err
	}

	chainPath := s.chainDir(chainID)
	if err := os.MkdirAll(chainPath, 0o755); err != nil {
		return IncrementalManifest{}, apierr.Internal("create incremental chain directory: " + err.Error())
	}

	existing, err := s.loadChainManifests(chainID)
	if err != nil {
		return IncrementalManifest{}, err
	}

	currentFiles, err := scanDirectoryFiles(ctx, cleanSource)
	if err != nil {
		return IncrementalManifest{}, err
	}

	nextSeq := nextSequenceNumber(existing)
	kind := IncrementalKindFull
	parentID := ""
	manifestFiles := make(map[string]FileManifestEntry)
	filesToArchive := make([]string, 0, len(currentFiles))

	if len(existing) == 0 {
		for rel, entry := range currentFiles {
			manifestFiles[rel] = entry
			filesToArchive = append(filesToArchive, rel)
		}
	} else {
		kind = IncrementalKindIncremental
		parentID = existing[len(existing)-1].BackupID
		effective := reconstructEffectiveFiles(existing)

		for rel, cur := range currentFiles {
			prev, ok := effective[rel]
			if !ok || prev.SHA256 != cur.SHA256 || prev.Size != cur.Size {
				manifestFiles[rel] = cur
				filesToArchive = append(filesToArchive, rel)
			}
		}
		for rel := range effective {
			if _, ok := currentFiles[rel]; !ok {
				manifestFiles[rel] = FileManifestEntry{
					Size:    0,
					Deleted: true,
				}
			}
		}
	}

	sort.Strings(filesToArchive)

	backupID := fmt.Sprintf("%06d-%s-%d", nextSeq, kind, time.Now().UTC().Unix())
	archiveFile := backupID + ".tar.gz"
	archivePath := filepath.Join(chainPath, archiveFile)

	archiveBytes, archiveChecksum, err := writeIncrementalArchive(ctx, cleanSource, archivePath, filesToArchive)
	if err != nil {
		_ = os.Remove(archivePath)
		return IncrementalManifest{}, err
	}

	manifest := IncrementalManifest{
		Version:         IncrementalManifestVersion,
		BackupID:        backupID,
		ChainID:         chainID,
		ParentID:        parentID,
		TargetName:      targetName,
		Kind:            kind,
		CreatedAt:       time.Now().UTC(),
		Files:           manifestFiles,
		ArchiveFile:     archiveFile,
		ArchiveChecksum: archiveChecksum,
		ArchiveBytes:    archiveBytes,
		DurationMs:      time.Since(start).Milliseconds(),
	}

	if err := writeManifestAtomic(filepath.Join(chainPath, backupID+".manifest.json"), manifest); err != nil {
		_ = os.Remove(archivePath)
		return IncrementalManifest{}, err
	}

	return manifest, nil
}

// VerifyBackupChain verifies every manifest, parent linkage, archive SHA256 checksum,
// and archived file content checksum in the chain.
func (s *Service) VerifyBackupChain(chainID string) (*ChainVerificationResult, error) {
	cleanChainID, err := sanitizeChainID(chainID)
	if err != nil {
		return nil, err
	}
	manifests, err := s.loadChainManifests(cleanChainID)
	if err != nil {
		return nil, err
	}
	if len(manifests) == 0 {
		return nil, apierr.NotFound("chain_not_found", fmt.Sprintf("incremental chain %q not found", cleanChainID))
	}
	return s.verifyManifestSlice(cleanChainID, manifests)
}

func (s *Service) verifyManifestSlice(chainID string, manifests []IncrementalManifest) (*ChainVerificationResult, error) {
	res := &ChainVerificationResult{
		ChainID: chainID,
		Valid:   true,
	}
	chainPath := s.chainDir(chainID)

	for i, m := range manifests {
		res.CheckedCount++
		if m.Version != IncrementalManifestVersion {
			res.Valid = false
			res.Issues = append(res.Issues, fmt.Sprintf("%s: unsupported manifest version %d", m.BackupID, m.Version))
			continue
		}
		if i == 0 {
			if m.Kind != IncrementalKindFull || m.ParentID != "" {
				res.Valid = false
				res.Issues = append(res.Issues, fmt.Sprintf("%s: chain must start with a full baseline without parentId", m.BackupID))
			}
		} else {
			if m.Kind != IncrementalKindIncremental || m.ParentID != manifests[i-1].BackupID {
				res.Valid = false
				res.Issues = append(res.Issues, fmt.Sprintf("%s: broken parent link (got %q, want %q)", m.BackupID, m.ParentID, manifests[i-1].BackupID))
			}
		}

		archivePath := filepath.Join(chainPath, m.ArchiveFile)
		actualSum, err := fileSHA256(archivePath)
		if err != nil {
			res.Valid = false
			res.Issues = append(res.Issues, fmt.Sprintf("%s: archive unreadable: %v", m.BackupID, err))
			continue
		}
		if actualSum != m.ArchiveChecksum {
			res.Valid = false
			res.Issues = append(res.Issues, fmt.Sprintf("%s: archive checksum mismatch (got %s, want %s)", m.BackupID, actualSum, m.ArchiveChecksum))
			continue
		}

		if err := verifyArchiveContents(archivePath, m.Files); err != nil {
			res.Valid = false
			res.Issues = append(res.Issues, fmt.Sprintf("%s: archive content verification failed: %v", m.BackupID, err))
		}
	}

	if !res.Valid {
		return res, apierr.Conflict("corrupt_backup_chain", strings.Join(res.Issues, "; "))
	}
	return res, nil
}

// RestoreIncrementalChain verifies the full baseline and all increments up to backupID
// before touching targetDir, then either returns a dry-run conflict summary or applies
// the restore in order.
func (s *Service) RestoreIncrementalChain(ctx context.Context, backupID, targetDir string, dryRun bool) (IncrementalRestoreResult, error) {
	if s.cfg.DryRun && !dryRun {
		return IncrementalRestoreResult{}, dryRunErr()
	}
	if err := ctx.Err(); err != nil {
		return IncrementalRestoreResult{}, err
	}
	start := time.Now()

	chainID, manifests, targetIdx, err := s.findChainForBackup(backupID)
	if err != nil {
		return IncrementalRestoreResult{}, err
	}

	restoreSlice := manifests[:targetIdx+1]

	// Verify all manifests and archives up to backupID BEFORE overwriting targetDir.
	if _, err := s.verifyManifestSlice(chainID, restoreSlice); err != nil {
		return IncrementalRestoreResult{}, err
	}

	cleanTarget := filepath.Clean(targetDir)
	effective := reconstructEffectiveFiles(restoreSlice)

	result := IncrementalRestoreResult{
		ChainID:  chainID,
		BackupID: backupID,
		DryRun:   dryRun,
		Verified: true,
	}

	// Compute summary & conflicts against current targetDir.
	existingTarget := map[string]FileManifestEntry{}
	if info, statErr := os.Stat(cleanTarget); statErr == nil && info.IsDir() {
		existingTarget, err = scanDirectoryFiles(ctx, cleanTarget)
		if err != nil {
			return IncrementalRestoreResult{}, err
		}
	}

	for rel := range effective {
		if _, exists := existingTarget[rel]; exists {
			result.UpdatedCount++
			result.Conflicts = append(result.Conflicts, RestoreConflict{Path: rel, Action: "overwrite"})
		} else {
			result.AddedCount++
		}
	}
	// Track deletions from increments in the restore slice.
	deletedSet := make(map[string]struct{})
	for _, m := range restoreSlice {
		for rel, entry := range m.Files {
			if entry.Deleted {
				deletedSet[rel] = struct{}{}
			} else {
				delete(deletedSet, rel)
			}
		}
	}
	for rel := range deletedSet {
		if _, exists := existingTarget[rel]; exists {
			result.DeletedCount++
			result.Conflicts = append(result.Conflicts, RestoreConflict{Path: rel, Action: "delete"})
		}
	}
	sort.Slice(result.Conflicts, func(i, j int) bool {
		return result.Conflicts[i].Path < result.Conflicts[j].Path
	})

	if dryRun {
		result.RestoredFiles = len(effective)
		result.DurationMs = time.Since(start).Milliseconds()
		return result, nil
	}

	if err := os.MkdirAll(cleanTarget, 0o755); err != nil {
		return IncrementalRestoreResult{}, apierr.Internal("create target directory: " + err.Error())
	}

	chainPath := s.chainDir(chainID)
	for _, m := range restoreSlice {
		if err := ctx.Err(); err != nil {
			return IncrementalRestoreResult{}, err
		}
		archivePath := filepath.Join(chainPath, m.ArchiveFile)
		if err := extractIncrementalArchive(ctx, archivePath, cleanTarget); err != nil {
			return IncrementalRestoreResult{}, err
		}
		for rel, entry := range m.Files {
			if !entry.Deleted {
				continue
			}
			destPath, err := safeJoinTarget(cleanTarget, rel)
			if err != nil {
				return IncrementalRestoreResult{}, err
			}
			if err := os.Remove(destPath); err != nil && !errors.Is(err, os.ErrNotExist) {
				return IncrementalRestoreResult{}, apierr.Internal("remove deleted file during restore: " + err.Error())
			}
		}
	}

	result.Applied = true
	result.RestoredFiles = len(effective)
	result.DurationMs = time.Since(start).Milliseconds()
	return result, nil
}

// PruneIncrementalChain prunes older backups in chainID while keeping the latest keepLast
// restore points intact and restorable. If the cutoff falls on an increment, it consolidates
// the prefix into a new full baseline at the oldest retained restore point so no retained
// restore point is broken.
func (s *Service) PruneIncrementalChain(chainID string, keepLast int) (IncrementalPruneResult, error) {
	if s.cfg.DryRun {
		return IncrementalPruneResult{}, dryRunErr()
	}
	if keepLast < 1 {
		return IncrementalPruneResult{}, apierr.BadRequest("invalid_request", "keepLast must be at least 1")
	}
	cleanChainID, err := sanitizeChainID(chainID)
	if err != nil {
		return IncrementalPruneResult{}, err
	}

	manifests, err := s.loadChainManifests(cleanChainID)
	if err != nil {
		return IncrementalPruneResult{}, err
	}
	if len(manifests) == 0 {
		return IncrementalPruneResult{}, apierr.NotFound("chain_not_found", fmt.Sprintf("incremental chain %q not found", cleanChainID))
	}

	result := IncrementalPruneResult{
		ChainID:  cleanChainID,
		KeepLast: keepLast,
	}

	if len(manifests) <= keepLast {
		for _, m := range manifests {
			result.RetainedIDs = append(result.RetainedIDs, m.BackupID)
		}
		return result, nil
	}

	cutoff := len(manifests) - keepLast
	chainPath := s.chainDir(cleanChainID)

	// If the oldest retained manifest is not already a full baseline, consolidate
	// manifests[0..cutoff] into a full baseline at manifests[cutoff].
	if manifests[cutoff].Kind != IncrementalKindFull {
		if _, err := s.verifyManifestSlice(cleanChainID, manifests[:cutoff+1]); err != nil {
			return IncrementalPruneResult{}, err
		}
		consolidated, err := s.consolidatePrefix(cleanChainID, manifests[:cutoff+1])
		if err != nil {
			return IncrementalPruneResult{}, err
		}
		manifests[cutoff] = consolidated
		result.Consolidated = true
		result.NewBaselineID = consolidated.BackupID
	}

	// Delete manifests[0..cutoff-1] and their archives.
	for i := 0; i < cutoff; i++ {
		old := manifests[i]
		_ = os.Remove(filepath.Join(chainPath, old.ArchiveFile))
		_ = os.Remove(filepath.Join(chainPath, old.BackupID+".manifest.json"))
		result.PrunedIDs = append(result.PrunedIDs, old.BackupID)
	}

	for i := cutoff; i < len(manifests); i++ {
		result.RetainedIDs = append(result.RetainedIDs, manifests[i].BackupID)
	}
	return result, nil
}

// consolidatePrefix materializes manifests[0..len-1] into a standalone full baseline
// replacing manifests[len-1] in-place.
func (s *Service) consolidatePrefix(chainID string, prefix []IncrementalManifest) (IncrementalManifest, error) {
	target := prefix[len(prefix)-1]
	chainPath := s.chainDir(chainID)

	tmpDir, err := os.MkdirTemp("", "clouddeck-inc-consolidate-*")
	if err != nil {
		return IncrementalManifest{}, apierr.Internal("create temp dir for consolidation: " + err.Error())
	}
	defer os.RemoveAll(tmpDir)

	ctx := context.Background()
	for _, m := range prefix {
		if err := extractIncrementalArchive(ctx, filepath.Join(chainPath, m.ArchiveFile), tmpDir); err != nil {
			return IncrementalManifest{}, err
		}
		for rel, entry := range m.Files {
			if !entry.Deleted {
				continue
			}
			dest, err := safeJoinTarget(tmpDir, rel)
			if err != nil {
				return IncrementalManifest{}, err
			}
			_ = os.Remove(dest)
		}
	}

	effective := reconstructEffectiveFiles(prefix)
	filesToArchive := make([]string, 0, len(effective))
	for rel := range effective {
		filesToArchive = append(filesToArchive, rel)
	}
	sort.Strings(filesToArchive)

	// Write new full archive to a temp file in chainPath, then replace target archive.
	newArchiveFile := fmt.Sprintf("%s-full.tar.gz", target.BackupID)
	newArchivePath := filepath.Join(chainPath, newArchiveFile)
	archiveBytes, archiveSum, err := writeIncrementalArchive(ctx, tmpDir, newArchivePath, filesToArchive)
	if err != nil {
		_ = os.Remove(newArchivePath)
		return IncrementalManifest{}, err
	}

	updated := IncrementalManifest{
		Version:         IncrementalManifestVersion,
		BackupID:        target.BackupID,
		ChainID:         target.ChainID,
		ParentID:        "",
		TargetName:      target.TargetName,
		Kind:            IncrementalKindFull,
		CreatedAt:       target.CreatedAt,
		Files:           effective,
		ArchiveFile:     newArchiveFile,
		ArchiveChecksum: archiveSum,
		ArchiveBytes:    archiveBytes,
		DurationMs:      target.DurationMs,
	}

	if err := writeManifestAtomic(filepath.Join(chainPath, target.BackupID+".manifest.json"), updated); err != nil {
		_ = os.Remove(newArchivePath)
		return IncrementalManifest{}, err
	}
	if target.ArchiveFile != newArchiveFile {
		_ = os.Remove(filepath.Join(chainPath, target.ArchiveFile))
	}
	return updated, nil
}

// ListIncrementalChains returns summaries of all incremental backup chains.
func (s *Service) ListIncrementalChains() ([]IncrementalChainSummary, error) {
	baseDir := s.incrementalDir()
	entries, err := os.ReadDir(baseDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return []IncrementalChainSummary{}, nil
		}
		return nil, apierr.Internal("read incremental backups directory: " + err.Error())
	}

	chains := make([]IncrementalChainSummary, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		chainID := entry.Name()
		manifests, err := s.loadChainManifests(chainID)
		if err != nil || len(manifests) == 0 {
			continue
		}
		var totalBytes int64
		for _, m := range manifests {
			totalBytes += m.ArchiveBytes
		}
		latest := manifests[len(manifests)-1]
		chains = append(chains, IncrementalChainSummary{
			ChainID:      chainID,
			TargetName:   latest.TargetName,
			TotalBytes:   totalBytes,
			RestoreCount: len(manifests),
			LatestAt:     latest.CreatedAt,
			Manifests:    manifests,
		})
	}
	sort.Slice(chains, func(i, j int) bool {
		return chains[i].LatestAt.After(chains[j].LatestAt)
	})
	return chains, nil
}

func (s *Service) loadChainManifests(chainID string) ([]IncrementalManifest, error) {
	chainPath := s.chainDir(chainID)
	entries, err := os.ReadDir(chainPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, apierr.Internal("read chain directory: " + err.Error())
	}

	manifests := make([]IncrementalManifest, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".manifest.json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(chainPath, entry.Name()))
		if err != nil {
			return nil, apierr.Internal("read manifest: " + err.Error())
		}
		var m IncrementalManifest
		if err := json.Unmarshal(data, &m); err != nil {
			return nil, apierr.Conflict("corrupt_manifest", fmt.Sprintf("invalid manifest %s: %v", entry.Name(), err))
		}
		manifests = append(manifests, m)
	}

	sort.Slice(manifests, func(i, j int) bool {
		si := parseSequenceNumber(manifests[i].BackupID)
		sj := parseSequenceNumber(manifests[j].BackupID)
		if si != sj {
			return si < sj
		}
		if !manifests[i].CreatedAt.Equal(manifests[j].CreatedAt) {
			return manifests[i].CreatedAt.Before(manifests[j].CreatedAt)
		}
		return manifests[i].BackupID < manifests[j].BackupID
	})
	return manifests, nil
}

func (s *Service) findChainForBackup(backupID string) (string, []IncrementalManifest, int, error) {
	if strings.TrimSpace(backupID) == "" {
		return "", nil, -1, apierr.BadRequest("invalid_request", "backupId is required")
	}
	entries, err := os.ReadDir(s.incrementalDir())
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", nil, -1, apierr.NotFound("backup_not_found", fmt.Sprintf("incremental backup %q not found", backupID))
		}
		return "", nil, -1, apierr.Internal("read incremental directory: " + err.Error())
	}
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		chainID := entry.Name()
		manifests, err := s.loadChainManifests(chainID)
		if err != nil {
			return "", nil, -1, err
		}
		for i, m := range manifests {
			if m.BackupID == backupID {
				return chainID, manifests, i, nil
			}
		}
	}
	return "", nil, -1, apierr.NotFound("backup_not_found", fmt.Sprintf("incremental backup %q not found", backupID))
}

func nextSequenceNumber(manifests []IncrementalManifest) int {
	maxSeq := 0
	for _, m := range manifests {
		if seq := parseSequenceNumber(m.BackupID); seq > maxSeq {
			maxSeq = seq
		}
	}
	return maxSeq + 1
}

func parseSequenceNumber(backupID string) int {
	parts := strings.SplitN(backupID, "-", 2)
	if len(parts) == 0 {
		return 0
	}
	n, err := strconv.Atoi(parts[0])
	if err != nil {
		return 0
	}
	return n
}

func reconstructEffectiveFiles(manifests []IncrementalManifest) map[string]FileManifestEntry {
	effective := make(map[string]FileManifestEntry)
	for _, m := range manifests {
		for rel, entry := range m.Files {
			if entry.Deleted {
				delete(effective, rel)
			} else {
				effective[rel] = entry
			}
		}
	}
	return effective
}

func scanDirectoryFiles(ctx context.Context, root string) (map[string]FileManifestEntry, error) {
	files := make(map[string]FileManifestEntry)
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		// Skip symlinks to prevent escaping sourceDir.
		if d.Type()&os.ModeSymlink != 0 {
			return nil
		}
		rel, err := filepath.Rel(root, p)
		if err != nil {
			return err
		}
		relSlash := filepath.ToSlash(rel)
		info, err := d.Info()
		if err != nil {
			return err
		}
		sum, err := fileSHA256(p)
		if err != nil {
			return err
		}
		files[relSlash] = FileManifestEntry{
			SHA256: sum,
			Size:   info.Size(),
		}
		return nil
	})
	if err != nil {
		return nil, apierr.Internal("scan directory: " + err.Error())
	}
	return files, nil
}

func writeIncrementalArchive(ctx context.Context, sourceDir, archivePath string, relPaths []string) (int64, string, error) {
	f, err := os.Create(archivePath)
	if err != nil {
		return 0, "", apierr.Internal("create incremental archive: " + err.Error())
	}
	defer f.Close()

	hasher := sha256.New()
	mw := io.MultiWriter(f, hasher)
	gz := gzip.NewWriter(mw)
	tw := tar.NewWriter(gz)

	for _, rel := range relPaths {
		if err := ctx.Err(); err != nil {
			_ = tw.Close()
			_ = gz.Close()
			return 0, "", err
		}
		fullPath, err := safeJoinTarget(sourceDir, rel)
		if err != nil {
			_ = tw.Close()
			_ = gz.Close()
			return 0, "", err
		}
		info, err := os.Stat(fullPath)
		if err != nil {
			_ = tw.Close()
			_ = gz.Close()
			return 0, "", apierr.Internal("stat file for archive: " + err.Error())
		}
		hdr, err := tar.FileInfoHeader(info, "")
		if err != nil {
			_ = tw.Close()
			_ = gz.Close()
			return 0, "", apierr.Internal("create tar header: " + err.Error())
		}
		hdr.Name = rel
		if err := tw.WriteHeader(hdr); err != nil {
			_ = tw.Close()
			_ = gz.Close()
			return 0, "", apierr.Internal("write tar header: " + err.Error())
		}
		srcFile, err := os.Open(fullPath)
		if err != nil {
			_ = tw.Close()
			_ = gz.Close()
			return 0, "", apierr.Internal("open file for archive: " + err.Error())
		}
		if _, err := io.Copy(tw, srcFile); err != nil {
			_ = srcFile.Close()
			_ = tw.Close()
			_ = gz.Close()
			return 0, "", apierr.Internal("write file to archive: " + err.Error())
		}
		_ = srcFile.Close()
	}

	if err := tw.Close(); err != nil {
		_ = gz.Close()
		return 0, "", apierr.Internal("close tar writer: " + err.Error())
	}
	if err := gz.Close(); err != nil {
		return 0, "", apierr.Internal("close gzip writer: " + err.Error())
	}

	stat, err := f.Stat()
	if err != nil {
		return 0, "", apierr.Internal("stat archive: " + err.Error())
	}
	return stat.Size(), hex.EncodeToString(hasher.Sum(nil)), nil
}

func verifyArchiveContents(archivePath string, expected map[string]FileManifestEntry) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return err
	}
	defer f.Close()

	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	defer gz.Close()

	tr := tar.NewReader(gz)
	seen := make(map[string]struct{})
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return err
		}
		if hdr.Typeflag != tar.TypeReg {
			continue
		}
		h := sha256.New()
		n, err := io.Copy(h, tr)
		if err != nil {
			return err
		}
		sum := hex.EncodeToString(h.Sum(nil))
		entry, ok := expected[hdr.Name]
		if !ok || entry.Deleted {
			return fmt.Errorf("unexpected archived file %q", hdr.Name)
		}
		if entry.Size != n || entry.SHA256 != sum {
			return fmt.Errorf("file %q checksum/size mismatch", hdr.Name)
		}
		seen[hdr.Name] = struct{}{}
	}
	for rel, entry := range expected {
		if entry.Deleted {
			continue
		}
		if _, ok := seen[rel]; !ok {
			return fmt.Errorf("missing archived file %q", rel)
		}
	}
	return nil
}

func extractIncrementalArchive(ctx context.Context, archivePath, targetDir string) error {
	f, err := os.Open(archivePath)
	if err != nil {
		return apierr.Internal("open incremental archive: " + err.Error())
	}
	defer f.Close()

	gz, err := gzip.NewReader(f)
	if err != nil {
		return apierr.Conflict("corrupt_archive", "invalid gzip stream: "+err.Error())
	}
	defer gz.Close()

	tr := tar.NewReader(gz)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return apierr.Conflict("corrupt_archive", "read tar entry: "+err.Error())
		}
		if hdr.Typeflag != tar.TypeReg {
			continue
		}
		destPath, err := safeJoinTarget(targetDir, hdr.Name)
		if err != nil {
			return err
		}
		if err := os.MkdirAll(filepath.Dir(destPath), 0o755); err != nil {
			return apierr.Internal("create parent directory: " + err.Error())
		}
		mode := os.FileMode(hdr.Mode) & 0o777
		if mode == 0 {
			mode = 0o644
		}
		out, err := os.OpenFile(destPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
		if err != nil {
			return apierr.Internal("create restored file: " + err.Error())
		}
		if _, err := io.Copy(out, tr); err != nil {
			_ = out.Close()
			return apierr.Internal("write restored file: " + err.Error())
		}
		if err := out.Close(); err != nil {
			return apierr.Internal("close restored file: " + err.Error())
		}
	}
	return nil
}

func safeJoinTarget(baseDir, relPath string) (string, error) {
	cleanRel := filepath.Clean(filepath.FromSlash(relPath))
	if cleanRel == "." || filepath.IsAbs(cleanRel) || strings.HasPrefix(cleanRel, ".."+string(filepath.Separator)) || cleanRel == ".." {
		return "", apierr.BadRequest("invalid_path", fmt.Sprintf("unsafe relative path %q", relPath))
	}
	joined := filepath.Join(baseDir, cleanRel)
	relCheck, err := filepath.Rel(baseDir, joined)
	if err != nil || strings.HasPrefix(relCheck, "..") {
		return "", apierr.BadRequest("invalid_path", fmt.Sprintf("path %q escapes base directory", relPath))
	}
	return joined, nil
}

func writeManifestAtomic(path string, m IncrementalManifest) error {
	data, err := json.MarshalIndent(m, "", "  ")
	if err != nil {
		return apierr.Internal("marshal manifest: " + err.Error())
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return apierr.Internal("write manifest temp file: " + err.Error())
	}
	if err := os.Rename(tmp, path); err != nil {
		_ = os.Remove(tmp)
		return apierr.Internal("rename manifest file: " + err.Error())
	}
	return nil
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
