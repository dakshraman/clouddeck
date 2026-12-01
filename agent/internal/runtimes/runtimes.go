// Package runtimes discovers the application runtimes installed on the host
// (Node.js, Python, Go, Ruby, PHP and friends) so the panel can offer real
// app hosting instead of static/PHP only.
package runtimes

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"sort"
	"strconv"
	"strings"
)

// Kind values returned in Runtime.Kind.
const (
	KindStatic = "static"
	KindPHP    = "php"
	KindNode   = "node"
	KindPython = "python"
	KindGo     = "go"
	KindRuby   = "ruby"
	KindJava   = "java"
	KindRust   = "rust"
	KindDocker = "docker"
	KindCustom = "custom"
)

// Runtime is one discovered runtime installation.
type Runtime struct {
	Kind    string   `json:"kind"`
	Label   string   `json:"label"`
	Version string   `json:"version"`
	Bin     string   `json:"bin,omitempty"`
	Paths   []string `json:"paths,omitempty"`
	Default bool     `json:"default,omitempty"`
}

// KindInfo describes one runtime family offered by the panel.
type KindInfo struct {
	Kind        string    `json:"kind"`
	Label       string    `json:"label"`
	Description string    `json:"description"`
	DefaultPort int       `json:"defaultPort,omitempty"`
	Versions    []Runtime `json:"versions"`
	Available   bool      `json:"available"`
}

var versionRe = regexp.MustCompile(`(\d+\.\d+(?:\.\d+)?)`)

// Detect returns every runtime family this host can run, with the versions
// that were actually found. A family with no installation is still returned
// with Available=false so the UI can explain what is missing.
func Detect() []KindInfo {
	out := []KindInfo{
		{
			Kind:        KindStatic,
			Label:       "Static site",
			Description: "Plain HTML, CSS, JavaScript and assets served straight from the webroot.",
			Available:   true,
		},
		{
			Kind:        KindPHP,
			Label:       "PHP",
			Description: "PHP-FPM application served through the site's PHP pool.",
			Available:   len(phpVersions()) > 0,
		},
		{
			Kind:        KindNode,
			Label:       "Node.js",
			Description: "Node.js app or SSR framework proxied through nginx (WebSocket ready).",
			DefaultPort: 3000,
			Versions:    detectNode(),
		},
		{
			Kind:        KindPython,
			Label:       "Python",
			Description: "WSGI/ASGI app (Django, Flask, FastAPI) or a script run under a process manager.",
			DefaultPort: 8000,
			Versions:    detectPython(),
		},
		{
			Kind:        KindGo,
			Label:       "Go",
			Description: "Compiled Go binary or `go run` service proxied through nginx.",
			DefaultPort: 8080,
			Versions:    detectGo(),
		},
		{
			Kind:        KindRuby,
			Label:       "Ruby",
			Description: "Ruby / Rack application proxied through nginx.",
			DefaultPort: 9292,
			Versions:    detectRuby(),
		},
		{
			Kind:        KindJava,
			Label:       "Java / Spring Boot",
			Description: "Spring Boot executable JAR, Quarkus, or Gradle/Maven Java application.",
			DefaultPort: 8080,
			Versions:    detectJava(),
		},
		{
			Kind:        KindRust,
			Label:       "Rust",
			Description: "Compiled Rust binary (Axum, Actix Web, Rocket) or `cargo run` service proxied through nginx.",
			DefaultPort: 8080,
			Versions:    detectRust(),
		},
		{
			Kind:        KindDocker,
			Label:       "Docker Container",
			Description: "Docker container or Compose stack proxied to local port.",
			DefaultPort: 8080,
			Versions:    detectDocker(),
		},
		{
			Kind:        KindCustom,
			Label:       "Custom command",
			Description: "Any long-running command you can start on a local port.",
			DefaultPort: 8080,
			Versions:    []Runtime{},
			Available:   true,
		},
	}
	for i := range out {
		if out[i].Versions == nil {
			out[i].Versions = []Runtime{}
		}
		if len(out[i].Versions) > 0 {
			out[i].Available = true
		}
	}
	return out
}

// Lookup returns the kind info for one runtime kind.
func Lookup(kind string) (KindInfo, bool) {
	for _, info := range Detect() {
		if info.Kind == kind {
			return info, true
		}
	}
	return KindInfo{}, false
}

// ValidKind reports whether kind is a runtime the agent understands.
func ValidKind(kind string) bool {
	switch kind {
	case KindStatic, KindPHP, KindNode, KindPython, KindGo, KindRuby, KindJava, KindDocker, KindCustom:
		return true
	}
	return false
}

// IsApp reports whether the kind runs as a supervised process behind a proxy
// (as opposed to static files or PHP-FPM).
func IsApp(kind string) bool {
	switch kind {
	case KindNode, KindPython, KindGo, KindRuby, KindJava, KindDocker, KindCustom:
		return true
	}
	return false
}

// DefaultPort returns the conventional local port for a runtime kind.
func DefaultPort(kind string) int {
	info, ok := Lookup(kind)
	if !ok {
		return 8080
	}
	if info.DefaultPort == 0 {
		return 8080
	}
	return info.DefaultPort
}

func detectNode() []Runtime {
	var found []Runtime
	if bin, version := probe("node", "-v"); version != "" {
		found = append(found, Runtime{Kind: KindNode, Label: "Node.js", Version: version, Bin: bin, Default: true})
	}
	for _, dir := range []string{"/www/server/nodejs", "/usr/local/nodejs", "/usr/local/n/versions/node", "/opt/nodejs"} {
		for _, v := range versionedDirs(dir, func(name string) bool { return versionRe.MatchString(name) }) {
			bin := filepath.Join(dir, v, "bin", "node")
			if !isExecutable(bin) {
				continue
			}
			found = append(found, Runtime{
				Kind:    KindNode,
				Label:   "Node.js",
				Version: strings.TrimPrefix(v, "v"),
				Bin:     bin,
				Paths:   []string{filepath.Dir(bin)},
			})
		}
	}
	return dedupe(found)
}

func detectPython() []Runtime {
	var found []Runtime
	defaultBin, defaultVer := probe("python3", "--version")
	if defaultVer != "" {
		found = append(found, Runtime{Kind: KindPython, Label: "Python", Version: defaultVer, Bin: defaultBin, Default: true})
	}
	// Discover individual python3.x binaries in /usr/bin
	if matches, err := filepath.Glob("/usr/bin/python3.[0-9]*"); err == nil {
		for _, bin := range matches {
			if !isExecutable(bin) {
				continue
			}
			out, err := exec.Command(bin, "--version").CombinedOutput()
			if err != nil {
				continue
			}
			v := versionRe.FindString(string(out))
			if v == "" {
				continue
			}
			isDef := bin == defaultBin
			found = append(found, Runtime{
				Kind:    KindPython,
				Label:   "Python",
				Version: v,
				Bin:     bin,
				Default: isDef,
			})
		}
	}
	for _, dir := range []string{"/www/server/pyporject_evn", "/www/server/pyenv/versions", "/opt/python"} {
		for _, v := range versionedDirs(dir, func(name string) bool { return true }) {
			bin := filepath.Join(dir, v, "bin", "python3")
			if !isExecutable(bin) {
				continue
			}
			found = append(found, Runtime{
				Kind:    KindPython,
				Label:   "Python",
				Version: strings.TrimPrefix(v, "python"),
				Bin:     bin,
				Paths:   []string{filepath.Dir(bin)},
			})
		}
	}
	return dedupe(found)
}

func detectGo() []Runtime {
	if bin, version := probe("go", "version"); version != "" {
		return []Runtime{{Kind: KindGo, Label: "Go", Version: version, Bin: bin, Default: true}}
	}
	return []Runtime{}
}

func detectRuby() []Runtime {
	if bin, version := probe("ruby", "--version"); version != "" {
		return []Runtime{{Kind: KindRuby, Label: "Ruby", Version: version, Bin: bin, Default: true}}
	}
	return []Runtime{}
}

func detectRust() []Runtime {
	if bin, version := probe("rustc", "--version"); version != "" {
		return []Runtime{{Kind: KindRust, Label: "Rust", Version: version, Bin: bin, Default: true}}
	}
	return []Runtime{}
}

func detectJava() []Runtime {
	var found []Runtime
	defaultBin, defaultVer := probe("java", "-version")
	if defaultVer != "" {
		found = append(found, Runtime{Kind: KindJava, Label: "Java", Version: defaultVer, Bin: defaultBin, Default: true})
	}
	// Discover installed JDKs under /usr/lib/jvm
	if entries, err := os.ReadDir("/usr/lib/jvm"); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			name := entry.Name()
			if strings.HasPrefix(name, "java-") {
				bin := filepath.Join("/usr/lib/jvm", name, "bin", "java")
				if !isExecutable(bin) {
					continue
				}
				out, err := exec.Command(bin, "-version").CombinedOutput()
				if err != nil && len(out) == 0 {
					continue
				}
				v := versionRe.FindString(string(out))
				if v == "" {
					continue
				}
				found = append(found, Runtime{
					Kind:    KindJava,
					Label:   "Java",
					Version: v,
					Bin:     bin,
					Default: bin == defaultBin,
				})
			}
		}
	}
	return dedupe(found)
}

func detectDocker() []Runtime {
	if bin, version := probe("docker", "--version"); version != "" {
		return []Runtime{{Kind: KindDocker, Label: "Docker", Version: version, Bin: bin, Default: true}}
	}
	return []Runtime{}
}

// probe runs `name args...` and extracts the first semantic version it prints.
// The agent usually runs as a systemd service with a minimal PATH, so common
// install locations are tried when LookPath fails.
func probe(name string, args ...string) (string, string) {
	if runtime.GOOS != "linux" && runtime.GOOS != "darwin" {
		return "", ""
	}
	path, err := exec.LookPath(name)
	if err != nil {
		path = ""
		for _, candidate := range fallbackPaths[name] {
			if isExecutable(candidate) {
				path = candidate
				break
			}
		}
		if path == "" {
			return "", ""
		}
	}
	out, err := exec.Command(path, args...).CombinedOutput()
	if err != nil && len(out) == 0 {
		return path, ""
	}
	match := versionRe.FindString(string(out))
	return path, match
}

// fallbackPaths lists where each runtime usually lives when it is not on the
// service's PATH (notably /usr/local/go/bin, Homebrew paths and /opt).
var fallbackPaths = map[string][]string{
	"node":    {"/usr/local/bin/node", "/usr/bin/node", "/opt/homebrew/bin/node", "/snap/bin/node"},
	"python3": {"/usr/bin/python3", "/usr/local/bin/python3", "/opt/homebrew/bin/python3"},
	"go":      {"/usr/local/go/bin/go", "/usr/local/bin/go", "/opt/homebrew/bin/go", "/usr/lib/go/bin/go", "/usr/bin/go", "/snap/bin/go", "/opt/go/bin/go"},
	"ruby":    {"/usr/bin/ruby", "/usr/local/bin/ruby", "/opt/homebrew/bin/ruby", "/snap/bin/ruby", "/opt/ruby/bin/ruby"},
	"java":    {"/usr/bin/java", "/usr/local/bin/java", "/opt/homebrew/bin/java", "/usr/lib/jvm/default-java/bin/java"},
	"rustc":   {"/root/.cargo/bin/rustc", "/usr/local/cargo/bin/rustc", "/usr/bin/rustc", "/usr/local/bin/rustc", "/opt/homebrew/bin/rustc"},
	"docker":  {"/usr/bin/docker", "/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker"},
	"php":     {"/usr/bin/php", "/usr/local/bin/php", "/opt/homebrew/bin/php"},
}

func versionedDirs(root string, accept func(string) bool) []string {
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil
	}
	var out []string
	for _, entry := range entries {
		if !entry.IsDir() || !accept(entry.Name()) {
			continue
		}
		out = append(out, entry.Name())
	}
	sort.Slice(out, func(i, j int) bool { return lessVersion(out[i], out[j]) })
	return out
}

// lessVersion orders 3.9 before 3.12 and v8 before v22.
func lessVersion(a, b string) bool {
	an := versionNumbers(a)
	bn := versionNumbers(b)
	for i := 0; i < len(an) && i < len(bn); i++ {
		if an[i] != bn[i] {
			return an[i] < bn[i]
		}
	}
	return len(an) < len(bn)
}

func versionNumbers(v string) []int {
	var out []int
	for _, part := range strings.FieldsFunc(v, func(r rune) bool { return r == '.' || r == '-' || r == 'v' }) {
		n, err := strconv.Atoi(part)
		if err != nil {
			continue
		}
		out = append(out, n)
	}
	return out
}

func isExecutable(path string) bool {
	info, err := os.Stat(path)
	if err != nil || info.IsDir() {
		return false
	}
	return info.Mode()&0o111 != 0
}

// phpVersions lists the PHP-FPM versions present on the host.
func phpVersions() []string {
	var out []string
	searchDirs := []string{"/etc/php", "/opt/homebrew/etc/php", "/usr/local/etc/php", "/www/server/php"}
	for _, dir := range searchDirs {
		entries, err := os.ReadDir(dir)
		if err == nil {
			for _, entry := range entries {
				if entry.IsDir() && versionRe.MatchString(entry.Name()) {
					if !slices.Contains(out, entry.Name()) {
						out = append(out, entry.Name())
					}
				}
			}
		}
	}
	sort.Slice(out, func(i, j int) bool { return lessVersion(out[i], out[j]) })
	return out
}

// PHPVersions lists the PHP branches actually installed under base, for the
// runtime inventory. Unlike php.Available it never falls back to the default
// catalog, so a missing install is reported as missing.
func PHPVersions(base string) []Runtime {
	if base == "" {
		base = "/etc/php"
	}
	entries, err := os.ReadDir(base)
	if err != nil && base != "/etc/php" {
		return []Runtime{}
	}
	seenVersions := map[string]bool{}
	var versions []string
	if err == nil {
		for _, entry := range entries {
			if entry.IsDir() && versionRe.MatchString(entry.Name()) {
				seenVersions[entry.Name()] = true
				versions = append(versions, entry.Name())
			}
		}
	}
	if base == "/etc/php" {
		if altEntries, altErr := os.ReadDir("/www/server/php"); altErr == nil {
			for _, entry := range altEntries {
				if entry.IsDir() && versionRe.MatchString(entry.Name()) && !seenVersions[entry.Name()] {
					seenVersions[entry.Name()] = true
					versions = append(versions, entry.Name())
				}
			}
		}
	}
	sort.Slice(versions, func(i, j int) bool { return lessVersion(versions[i], versions[j]) })

	// Detect default PHP version from /usr/bin/php symlink or probe
	defaultVersion := ""
	if target, evalErr := filepath.EvalSymlinks("/usr/bin/php"); evalErr == nil {
		for _, version := range versions {
			if strings.HasSuffix(target, "php"+version) || strings.HasSuffix(target, "/"+version) {
				defaultVersion = version
				break
			}
		}
	}
	if defaultVersion == "" {
		if _, v := probe("php", "-v"); v != "" {
			for _, version := range versions {
				if v == version || strings.HasPrefix(v, version+".") {
					defaultVersion = version
					break
				}
			}
		}
	}

	out := make([]Runtime, 0, len(versions))
	for _, version := range versions {
		rt := Runtime{Kind: KindPHP, Label: "PHP", Version: version}
		if bin := "/usr/bin/php" + version; isExecutable(bin) {
			rt.Bin = bin
		} else if bin := filepath.Join("/www/server/php", version, "bin", "php"); isExecutable(bin) {
			rt.Bin = bin
		}
		if defaultVersion != "" && version == defaultVersion {
			rt.Default = true
		}
		out = append(out, rt)
	}
	return out
}

func dedupe(in []Runtime) []Runtime {
	seen := map[string]bool{}
	out := make([]Runtime, 0, len(in))
	for _, rt := range in {
		key := rt.Kind + "@" + rt.Version + "@" + rt.Bin
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, rt)
	}
	sort.Slice(out, func(i, j int) bool { return lessVersion(out[i].Version, out[j].Version) })
	return out
}
