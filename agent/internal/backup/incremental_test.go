package backup

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func writeTestFile(t *testing.T, root, rel, content string) {
	t.Helper()
	full := filepath.Join(root, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", full, err)
	}
	if err := os.WriteFile(full, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", full, err)
	}
}

func assertFileContent(t *testing.T, root, rel, want string) {
	t.Helper()
	full := filepath.Join(root, filepath.FromSlash(rel))
	got, err := os.ReadFile(full)
	if err != nil {
		t.Fatalf("read %s: %v", full, err)
	}
	if string(got) != want {
		t.Fatalf("%s content = %q, want %q", rel, string(got), want)
	}
}

func assertFileMissing(t *testing.T, root, rel string) {
	t.Helper()
	full := filepath.Join(root, filepath.FromSlash(rel))
	if _, err := os.Stat(full); !os.IsNotExist(err) {
		t.Fatalf("expected %s to be deleted, stat err = %v", rel, err)
	}
}

func TestIncrementalFullAndTwoIncrementsRoundTrip(t *testing.T) {
	h := newHarness(t, nil)
	ctx := context.Background()
	srcDir := filepath.Join(t.TempDir(), "src")

	// Baseline (full)
	writeTestFile(t, srcDir, "index.html", "v1-index")
	writeTestFile(t, srcDir, "assets/app.js", "v1-js")
	writeTestFile(t, srcDir, "old.txt", "to-be-deleted")

	m0, err := h.svc.CreateIncrementalBackup(ctx, srcDir, "example.com")
	if err != nil {
		t.Fatalf("CreateIncrementalBackup full: %v", err)
	}
	if m0.Kind != IncrementalKindFull {
		t.Fatalf("m0.Kind = %q, want %q", m0.Kind, IncrementalKindFull)
	}
	if m0.Version != IncrementalManifestVersion {
		t.Fatalf("m0.Version = %d, want %d", m0.Version, IncrementalManifestVersion)
	}
	if len(m0.Files) != 3 {
		t.Fatalf("m0.Files len = %d, want 3", len(m0.Files))
	}

	// Increment 1: modify index.html, add about.html
	writeTestFile(t, srcDir, "index.html", "v2-index")
	writeTestFile(t, srcDir, "about.html", "v2-about")

	m1, err := h.svc.CreateIncrementalBackup(ctx, srcDir, "example.com")
	if err != nil {
		t.Fatalf("CreateIncrementalBackup inc1: %v", err)
	}
	if m1.Kind != IncrementalKindIncremental || m1.ParentID != m0.BackupID {
		t.Fatalf("m1 = (%s, parent=%s), want incremental with parent %s", m1.Kind, m1.ParentID, m0.BackupID)
	}
	// Unchanged assets/app.js and old.txt should not be in m1.Files.
	if len(m1.Files) != 2 {
		t.Fatalf("m1.Files len = %d, want 2 (only changed/added)", len(m1.Files))
	}

	// Increment 2: delete old.txt, modify assets/app.js, add nested/new.txt
	if err := os.Remove(filepath.Join(srcDir, "old.txt")); err != nil {
		t.Fatalf("remove old.txt: %v", err)
	}
	writeTestFile(t, srcDir, "assets/app.js", "v3-js")
	writeTestFile(t, srcDir, "nested/new.txt", "v3-new")

	m2, err := h.svc.CreateIncrementalBackup(ctx, srcDir, "example.com")
	if err != nil {
		t.Fatalf("CreateIncrementalBackup inc2: %v", err)
	}
	if !m2.Files["old.txt"].Deleted {
		t.Fatalf("expected old.txt to be marked deleted in m2")
	}

	// Verify chain integrity
	ver, err := h.svc.VerifyBackupChain(m0.ChainID)
	if err != nil {
		t.Fatalf("VerifyBackupChain: %v", err)
	}
	if !ver.Valid || ver.CheckedCount != 3 {
		t.Fatalf("unexpected verification result: %+v", ver)
	}

	// Dry-run restore into a directory that has an existing file (conflict detection)
	restoreDir := filepath.Join(t.TempDir(), "restore")
	writeTestFile(t, restoreDir, "index.html", "existing-target-content")
	writeTestFile(t, restoreDir, "old.txt", "existing-old-content")

	dryRes, err := h.svc.RestoreIncrementalChain(ctx, m2.BackupID, restoreDir, true)
	if err != nil {
		t.Fatalf("RestoreIncrementalChain dryRun: %v", err)
	}
	if !dryRes.DryRun || dryRes.Applied || !dryRes.Verified {
		t.Fatalf("unexpected dry-run flags: %+v", dryRes)
	}
	if len(dryRes.Conflicts) != 2 {
		t.Fatalf("expected 2 conflicts (overwrite index.html, delete old.txt), got %+v", dryRes.Conflicts)
	}
	// Dry-run must not modify restoreDir.
	assertFileContent(t, restoreDir, "index.html", "existing-target-content")
	assertFileContent(t, restoreDir, "old.txt", "existing-old-content")

	// Actual restore
	applyRes, err := h.svc.RestoreIncrementalChain(ctx, m2.BackupID, restoreDir, false)
	if err != nil {
		t.Fatalf("RestoreIncrementalChain apply: %v", err)
	}
	if !applyRes.Applied || applyRes.RestoredFiles != 4 {
		t.Fatalf("unexpected apply result: %+v", applyRes)
	}
	assertFileContent(t, restoreDir, "index.html", "v2-index")
	assertFileContent(t, restoreDir, "about.html", "v2-about")
	assertFileContent(t, restoreDir, "assets/app.js", "v3-js")
	assertFileContent(t, restoreDir, "nested/new.txt", "v3-new")
	assertFileMissing(t, restoreDir, "old.txt")
}

func TestIncrementalCorruptArchiveDetectedBeforeOverwrite(t *testing.T) {
	h := newHarness(t, nil)
	ctx := context.Background()
	srcDir := filepath.Join(t.TempDir(), "src")

	writeTestFile(t, srcDir, "app.txt", "original")
	m0, err := h.svc.CreateIncrementalBackup(ctx, srcDir, "corrupt-site.test")
	if err != nil {
		t.Fatalf("CreateIncrementalBackup full: %v", err)
	}

	writeTestFile(t, srcDir, "app.txt", "updated")
	m1, err := h.svc.CreateIncrementalBackup(ctx, srcDir, "corrupt-site.test")
	if err != nil {
		t.Fatalf("CreateIncrementalBackup inc1: %v", err)
	}

	// Corrupt the increment archive on disk.
	corruptPath := filepath.Join(h.svc.chainDir(m1.ChainID), m1.ArchiveFile)
	if err := os.WriteFile(corruptPath, []byte("corrupted-bytes"), 0o644); err != nil {
		t.Fatalf("corrupt archive: %v", err)
	}

	if _, err := h.svc.VerifyBackupChain(m0.ChainID); err == nil {
		t.Fatalf("expected VerifyBackupChain to fail on corrupt archive")
	}

	// Target directory has live data that MUST NOT be overwritten when m1 is corrupt.
	targetDir := filepath.Join(t.TempDir(), "live")
	writeTestFile(t, targetDir, "app.txt", "do-not-clobber")

	if _, err := h.svc.RestoreIncrementalChain(ctx, m1.BackupID, targetDir, false); err == nil {
		t.Fatalf("expected RestoreIncrementalChain to reject corrupt increment")
	}
	assertFileContent(t, targetDir, "app.txt", "do-not-clobber")
}

func TestIncrementalChainAwarePruning(t *testing.T) {
	h := newHarness(t, nil)
	ctx := context.Background()
	srcDir := filepath.Join(t.TempDir(), "src")

	// Full: a=1, b=1
	writeTestFile(t, srcDir, "a.txt", "a1")
	writeTestFile(t, srcDir, "b.txt", "b1")
	m0, err := h.svc.CreateIncrementalBackup(ctx, srcDir, "prune-site.test")
	if err != nil {
		t.Fatalf("full: %v", err)
	}

	// Inc1: a=2, delete b, add c=1
	writeTestFile(t, srcDir, "a.txt", "a2")
	_ = os.Remove(filepath.Join(srcDir, "b.txt"))
	writeTestFile(t, srcDir, "c.txt", "c1")
	m1, err := h.svc.CreateIncrementalBackup(ctx, srcDir, "prune-site.test")
	if err != nil {
		t.Fatalf("inc1: %v", err)
	}

	// Inc2: c=2, add d=1
	writeTestFile(t, srcDir, "c.txt", "c2")
	writeTestFile(t, srcDir, "d.txt", "d1")
	m2, err := h.svc.CreateIncrementalBackup(ctx, srcDir, "prune-site.test")
	if err != nil {
		t.Fatalf("inc2: %v", err)
	}

	// Invalid keepLast
	if _, err := h.svc.PruneIncrementalChain(m0.ChainID, 0); err == nil {
		t.Fatalf("expected error for keepLast=0")
	}

	// Prune keeping last 2 (m1 and m2). m1 must be consolidated into a full baseline,
	// m0 pruned, and both m1 & m2 must remain valid and restorable.
	pruneRes, err := h.svc.PruneIncrementalChain(m0.ChainID, 2)
	if err != nil {
		t.Fatalf("PruneIncrementalChain: %v", err)
	}
	if !pruneRes.Consolidated || len(pruneRes.PrunedIDs) != 1 || pruneRes.PrunedIDs[0] != m0.BackupID {
		t.Fatalf("unexpected prune result: %+v", pruneRes)
	}
	if len(pruneRes.RetainedIDs) != 2 || pruneRes.RetainedIDs[0] != m1.BackupID || pruneRes.RetainedIDs[1] != m2.BackupID {
		t.Fatalf("unexpected retained IDs: %+v", pruneRes.RetainedIDs)
	}

	// Chain must verify cleanly after pruning.
	ver, err := h.svc.VerifyBackupChain(m0.ChainID)
	if err != nil || !ver.Valid || ver.CheckedCount != 2 {
		t.Fatalf("VerifyBackupChain after prune: ver=%+v err=%v", ver, err)
	}

	// Restore retained m1 (consolidated baseline)
	r1Dir := filepath.Join(t.TempDir(), "r1")
	if _, err := h.svc.RestoreIncrementalChain(ctx, m1.BackupID, r1Dir, false); err != nil {
		t.Fatalf("restore m1 after prune: %v", err)
	}
	assertFileContent(t, r1Dir, "a.txt", "a2")
	assertFileContent(t, r1Dir, "c.txt", "c1")
	assertFileMissing(t, r1Dir, "b.txt")
	assertFileMissing(t, r1Dir, "d.txt")

	// Restore retained m2
	r2Dir := filepath.Join(t.TempDir(), "r2")
	if _, err := h.svc.RestoreIncrementalChain(ctx, m2.BackupID, r2Dir, false); err != nil {
		t.Fatalf("restore m2 after prune: %v", err)
	}
	assertFileContent(t, r2Dir, "a.txt", "a2")
	assertFileContent(t, r2Dir, "c.txt", "c2")
	assertFileContent(t, r2Dir, "d.txt", "d1")
	assertFileMissing(t, r2Dir, "b.txt")
}
