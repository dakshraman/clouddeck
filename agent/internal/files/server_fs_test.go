package files

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"clouddeck/agent/internal/audit"
	"clouddeck/agent/internal/config"
	"clouddeck/agent/internal/store"
)

func newServerTestService(t *testing.T, dryRun bool) (*Service, string, string) {
	t.Helper()
	stateDir := t.TempDir()
	st, err := store.Open(stateDir)
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	auditDir := t.TempDir()
	auditLog, err := audit.Open(auditDir)
	if err != nil {
		t.Fatalf("audit.Open: %v", err)
	}
	cfg := config.Config{StateDir: stateDir, DryRun: dryRun}
	svc := New(st, auditLog, cfg)

	var root string
	if dryRun {
		root = filepath.Join(stateDir, "dryrun-fs")
	} else {
		root = t.TempDir()
		setServerRoot(svc, root)
		t.Cleanup(func() { setServerRoot(svc, "") })
	}
	return svc, root, filepath.Join(auditDir, "audit.log")
}

func TestNormalizeServerPath(t *testing.T) {
	valid := map[string]string{
		"":                   "/",
		"/":                  "/",
		"/etc/nginx":         "/etc/nginx",
		"/etc/nginx/":        "/etc/nginx",
		"etc/nginx":          "/etc/nginx",
		"/etc/nginx/../php":  "/etc/php",
		"/../../etc/passwd":  "/etc/passwd",
		"/var/www/site/file": "/var/www/site/file",
	}
	for raw, want := range valid {
		got, err := normalizeServerPath(raw)
		if err != nil {
			t.Errorf("normalizeServerPath(%q) unexpected error: %v", raw, err)
			continue
		}
		if got != want {
			t.Errorf("normalizeServerPath(%q) = %q, want %q", raw, got, want)
		}
	}

	invalid := []string{
		"../etc/passwd",
		"a/../b",
		"..",
		"/etc\x00/passwd",
		"/etc\\nginx",
		strings.Repeat("a", maxPathLen+1),
	}
	for _, raw := range invalid {
		_, err := normalizeServerPath(raw)
		assertCode(t, err, 400, "invalid_path")
	}
}

func TestServerDryRunSeedsDirs(t *testing.T) {
	svc, root, _ := newServerTestService(t, true)

	p, entries, err := svc.ListServer("")
	if err != nil {
		t.Fatalf("ListServer(\"\"): %v", err)
	}
	if p != "/" {
		t.Fatalf("ListServer(\"\") path = %q, want \"/\"", p)
	}
	names := map[string]bool{}
	for _, e := range entries {
		names[e.Name] = true
	}
	for _, want := range []string{"etc", "var", "home", "opt", "tmp"} {
		if !names[want] {
			t.Errorf("dryrun-fs missing seeded dir %q (root=%s)", want, root)
		}
	}
	p2, _, err := svc.ListServer("/etc/nginx")
	if err != nil {
		t.Fatalf("ListServer(\"/etc/nginx\"): %v", err)
	}
	if p2 != "/etc/nginx" {
		t.Errorf("got %q, want \"/etc/nginx\"", p2)
	}
}

func TestServerFSCRUDAndArchive(t *testing.T) {
	svc, root, auditPath := newServerTestService(t, false)

	// MkdirServer
	createdDir, err := svc.MkdirServer("/var/www/site1")
	if err != nil {
		t.Fatalf("MkdirServer: %v", err)
	}
	if createdDir != "/var/www/site1" {
		t.Fatalf("MkdirServer path = %q, want /var/www/site1", createdDir)
	}

	// WriteServer (new file)
	wr, err := svc.WriteServer("/var/www/site1/index.html", "<h1>hello</h1>")
	if err != nil {
		t.Fatalf("WriteServer: %v", err)
	}
	if wr.Path != "/var/www/site1/index.html" || wr.SizeBytes != 14 {
		t.Fatalf("unexpected WriteResult: %+v", wr)
	}

	// Preserve permissions on overwrite
	absIndex := filepath.Join(root, "var", "www", "site1", "index.html")
	if err := os.Chmod(absIndex, 0o750); err != nil {
		t.Fatalf("os.Chmod: %v", err)
	}
	if _, err := svc.WriteServer("/var/www/site1/index.html", "<h1>updated</h1>"); err != nil {
		t.Fatalf("WriteServer overwrite: %v", err)
	}
	fi, err := os.Stat(absIndex)
	if err != nil {
		t.Fatalf("os.Stat: %v", err)
	}
	if fi.Mode().Perm() != 0o750 {
		t.Errorf("permissions after WriteServer = %o, want 0750", fi.Mode().Perm())
	}

	// Audit log contains file.server.write
	auditBytes, err := os.ReadFile(auditPath)
	if err != nil {
		t.Fatalf("read audit log: %v", err)
	}
	if !bytes.Contains(auditBytes, []byte(ActionServerWrite)) {
		t.Errorf("audit log missing %q: %s", ActionServerWrite, string(auditBytes))
	}
	var lastRec audit.Record
	lines := strings.Split(strings.TrimSpace(string(auditBytes)), "\n")
	if err := json.Unmarshal([]byte(lines[len(lines)-1]), &lastRec); err != nil {
		t.Fatalf("unmarshal audit line: %v", err)
	}
	if lastRec.Action != ActionServerWrite || lastRec.Result != audit.ResultAccepted {
		t.Errorf("unexpected last audit record: %+v", lastRec)
	}

	// ReadServer
	rr, err := svc.ReadServer("/var/www/site1/index.html")
	if err != nil {
		t.Fatalf("ReadServer: %v", err)
	}
	if rr.Content != "<h1>updated</h1>" || rr.Path != "/var/www/site1/index.html" {
		t.Errorf("unexpected ReadResult: %+v", rr)
	}

	// ReadServer rejects binary (non-UTF-8)
	binPath := filepath.Join(root, "var", "www", "site1", "bin.dat")
	if err := os.WriteFile(binPath, []byte{0xff, 0xfe, 0x00}, 0o644); err != nil {
		t.Fatalf("write binary: %v", err)
	}
	_, err = svc.ReadServer("/var/www/site1/bin.dat")
	assertCode(t, err, 415, "not_text")

	// ListServer
	listPath, entries, err := svc.ListServer("/var/www/site1")
	if err != nil {
		t.Fatalf("ListServer: %v", err)
	}
	if listPath != "/var/www/site1" || len(entries) != 2 {
		t.Fatalf("ListServer = (%q, %d entries), want 2 entries", listPath, len(entries))
	}

	// DownloadServer & UploadServer
	dl, err := svc.DownloadServer("/var/www/site1/index.html")
	if err != nil {
		t.Fatalf("DownloadServer: %v", err)
	}
	if dl.Name != "index.html" || dl.SizeBytes != 16 {
		t.Errorf("unexpected Download: %+v", dl)
	}
	up, err := svc.UploadServer("/var/www/site1", "uploaded.txt", strings.NewReader("upload body"))
	if err != nil {
		t.Fatalf("UploadServer: %v", err)
	}
	if up.Name != "uploaded.txt" || up.SizeBytes != 11 {
		t.Errorf("unexpected Upload: %+v", up)
	}

	// CopyServer (file and directory)
	from, to, err := svc.CopyServer("/var/www/site1", "/var/www/site1-copy")
	if err != nil {
		t.Fatalf("CopyServer: %v", err)
	}
	if from != "/var/www/site1" || to != "/var/www/site1-copy" {
		t.Errorf("CopyServer returned (%q, %q)", from, to)
	}

	// ChmodServer (non-recursive and recursive)
	if _, err := svc.ChmodServer("/var/www/site1-copy/uploaded.txt", "0600", false); err != nil {
		t.Fatalf("ChmodServer file: %v", err)
	}
	if fi, err := os.Stat(filepath.Join(root, "var", "www", "site1-copy", "uploaded.txt")); err != nil || fi.Mode().Perm() != 0o600 {
		t.Errorf("ChmodServer file mode = %v, err = %v", fi.Mode().Perm(), err)
	}
	if _, err := svc.ChmodServer("/var/www/site1-copy", "0755", true); err != nil {
		t.Fatalf("ChmodServer recursive: %v", err)
	}
	if fi, err := os.Stat(filepath.Join(root, "var", "www", "site1-copy", "uploaded.txt")); err != nil || fi.Mode().Perm() != 0o755 {
		t.Errorf("ChmodServer recursive mode = %v, err = %v", fi.Mode().Perm(), err)
	}

	// RenameServer
	rf, rt, err := svc.RenameServer("/var/www/site1-copy/uploaded.txt", "/var/www/site1-copy/renamed.txt")
	if err != nil {
		t.Fatalf("RenameServer: %v", err)
	}
	if rf != "/var/www/site1-copy/uploaded.txt" || rt != "/var/www/site1-copy/renamed.txt" {
		t.Errorf("RenameServer = (%q, %q)", rf, rt)
	}

	// CompressServer & ExtractServer (zip and tar.gz)
	for _, tc := range []struct {
		format string
		arc    string
		dest   string
	}{
		{"zip", "/var/www/site1.zip", "/var/www/extracted-zip"},
		{"tar.gz", "/var/www/site1.tar.gz", "/var/www/extracted-tgz"},
	} {
		arcOut, err := svc.CompressServer([]string{"/var/www/site1"}, tc.arc, tc.format)
		if err != nil {
			t.Fatalf("CompressServer(%s): %v", tc.format, err)
		}
		if arcOut != tc.arc {
			t.Errorf("CompressServer(%s) = %q, want %q", tc.format, arcOut, tc.arc)
		}
		destOut, err := svc.ExtractServer(tc.arc, tc.dest)
		if err != nil {
			t.Fatalf("ExtractServer(%s): %v", tc.format, err)
		}
		if destOut != tc.dest {
			t.Errorf("ExtractServer(%s) = %q, want %q", tc.format, destOut, tc.dest)
		}
		extracted, err := svc.ReadServer(tc.dest + "/site1/index.html")
		if err != nil {
			t.Fatalf("ReadServer extracted (%s): %v", tc.format, err)
		}
		if extracted.Content != "<h1>updated</h1>" {
			t.Errorf("extracted content (%s) = %q", tc.format, extracted.Content)
		}
	}

	// DeleteServer (non-empty dir requires recursive=true)
	_, err = svc.DeleteServer("/var/www/site1-copy", false)
	assertCode(t, err, 409, "not_empty")

	delPath, err := svc.DeleteServer("/var/www/site1-copy", true)
	if err != nil {
		t.Fatalf("DeleteServer recursive: %v", err)
	}
	if delPath != "/var/www/site1-copy" {
		t.Errorf("DeleteServer = %q", delPath)
	}
}

func TestServerFSSafetyGuards(t *testing.T) {
	svc, root, _ := newServerTestService(t, false)
	for _, d := range []string{"proc/1", "sys/kernel", "dev", "tmp"} {
		mustMkdir(t, filepath.Join(root, filepath.FromSlash(d)))
	}
	mustWrite(t, filepath.Join(root, "proc", "1", "status"), "Name:\tinit\n")
	mustWrite(t, filepath.Join(root, "tmp", "ok.txt"), "ok")
	mustSymlink(t, filepath.Join(root, "proc", "1"), filepath.Join(root, "tmp", "proc-link"))

	protected := []string{"/", "/proc", "/proc/1/status", "/sys", "/sys/kernel", "/dev", "/dev/null"}
	for _, p := range protected {
		_, err := svc.WriteServer(p, "x")
		assertCode(t, err, 403, "forbidden_path")

		_, err = svc.DeleteServer(p, true)
		assertCode(t, err, 403, "forbidden_path")

		_, _, err = svc.RenameServer(p, "/tmp/moved")
		assertCode(t, err, 403, "forbidden_path")

		_, _, err = svc.RenameServer("/tmp/ok.txt", p)
		assertCode(t, err, 403, "forbidden_path")

		_, err = svc.ChmodServer(p, "0644", false)
		assertCode(t, err, 403, "forbidden_path")

		_, err = svc.MkdirServer(p)
		assertCode(t, err, 403, "forbidden_path")

		_, err = svc.ExtractServer("/tmp/a.zip", p)
		assertCode(t, err, 403, "forbidden_path")
	}

	// Symlink pointing into /proc must never be followed on writes
	_, err := svc.WriteServer("/tmp/proc-link/status", "evil")
	assertCode(t, err, 403, "forbidden_path")

	// Reading /proc is allowed
	res, err := svc.ReadServer("/proc/1/status")
	if err != nil {
		t.Fatalf("ReadServer(/proc/1/status) unexpected error: %v", err)
	}
	if !strings.Contains(res.Content, "init") {
		t.Errorf("ReadServer(/proc/1/status) = %q", res.Content)
	}
}
