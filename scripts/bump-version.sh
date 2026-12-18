#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION_FILE="$ROOT_DIR/VERSION"

if [ "${1:-}" != "" ]; then
  NEW_VERSION="${1#v}"
  OLD_VERSION="$(tr -d '[:space:]' < "$VERSION_FILE")"
  echo "$NEW_VERSION" > "$VERSION_FILE"
else
  NEW_VERSION="$(tr -d '[:space:]' < "$VERSION_FILE")"
  OLD_VERSION=""
fi

python3 - "$ROOT_DIR" "$NEW_VERSION" "$OLD_VERSION" << 'PY'
import sys, re, pathlib

root = pathlib.Path(sys.argv[1])
new_v = sys.argv[2]
old_v = sys.argv[3]

files = [
    "agent/internal/server/server.go",
    "panel/package.json",
    "site/package.json",
    "scripts/clouddeck",
    "scripts/install.sh",
    "scripts/install-windows.ps1",
    "site/install.sh",
    "site/install.ps1",
    "site/public/install.sh",
    "site/public/install.ps1",
    "site/public/clouddeck",
]

for rel in files:
    p = root / rel
    if not p.exists():
        continue
    text = p.read_text()
    if rel.endswith("package.json"):
        text = re.sub(r'("version"\s*:\s*")[^"]+(")', rf'\g<1>{new_v}\g<2>', text, count=1)
    elif old_v:
        text = text.replace(old_v, new_v)
    else:
        text = re.sub(r'\b0\.6\.\d+\b', new_v, text)
    p.write_text(text)
    print(f"Synced {rel} -> {new_v}")
PY
