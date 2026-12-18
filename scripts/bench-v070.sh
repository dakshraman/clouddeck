#!/usr/bin/env bash
# CloudDeck v0.7.0 baseline and regression measurement script.
# Runs Go server benchmarks, measures agent binary size and idle RSS,
# inspects Next.js panel bundle sizes, and emits JSON + Markdown reports.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="${TMPDIR:-/tmp}/clouddeck-bench"
BENCHTIME="1s"
SKIP_PANEL_BUILD=0
SKIP_AGENT_RSS=0
CHECK_BUDGETS=0
AGENT_RSS_BUDGET_MIB=30

usage() {
  cat <<'EOF'
Usage: scripts/bench-v070.sh [options]

Options:
  --out-dir DIR        Directory for JSON and Markdown reports (default: $TMPDIR/clouddeck-bench)
  --benchtime DUR      Go benchmark duration per test (default: 1s)
  --skip-panel-build   Measure existing panel/.next without running npm run build
  --skip-agent-rss     Skip building/starting the agent binary to measure idle RSS
  --check-budgets      Exit non-zero if a measured hard budget is exceeded
  -h, --help           Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out-dir)
      OUT_DIR="$2"
      shift 2
      ;;
    --benchtime)
      BENCHTIME="$2"
      shift 2
      ;;
    --skip-panel-build)
      SKIP_PANEL_BUILD=1
      shift
      ;;
    --skip-agent-rss)
      SKIP_AGENT_RSS=1
      shift
      ;;
    --check-budgets)
      CHECK_BUDGETS=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

mkdir -p "$OUT_DIR"
TMP_WORK="$(mktemp -d)"
AGENT_PID=""
cleanup() {
  if [[ -n "$AGENT_PID" ]]; then
    kill "$AGENT_PID" 2>/dev/null || true
    wait "$AGENT_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP_WORK"
}
trap cleanup EXIT

json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/\\t/g'
}

dir_size_bytes() {
  local target="$1"
  if [[ ! -d "$target" ]]; then
    echo 0
    return
  fi
  du -sb "$target" 2>/dev/null | awk '{print $1}' || echo 0
}

bytes_to_mib() {
  awk -v b="${1:-0}" 'BEGIN { printf "%.2f", b / 1048576 }'
}

# Environment metadata
COMMIT="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo "unknown")"
TIMESTAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
OS_INFO="$(uname -srm)"
CPU_CORES="$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null || echo "unknown")"
RAM_TOTAL_MIB="$(awk '/MemTotal:/ { printf "%.0f", $2/1024 }' /proc/meminfo 2>/dev/null || echo "0")"
GO_VERSION="$(go version 2>/dev/null | awk '{print $3}' || echo "unavailable")"
NODE_VERSION="$(node -v 2>/dev/null || echo "unavailable")"

# 1. Go benchmarks
GO_BENCH_RAW="$TMP_WORK/go-bench.txt"
echo "==> Running Go server benchmarks (-benchtime=$BENCHTIME)..."
(
  cd "$ROOT/agent"
  go test -run='^$' -bench=. -benchmem -benchtime="$BENCHTIME" ./internal/server/...
) | tee "$GO_BENCH_RAW"

GO_BENCH_JSON="$(awk '
  /^Benchmark/ {
    name=$1
    iters=$2
    ns="0"; bytes="0"; allocs="0"
    for (i=3; i<=NF; i++) {
      if ($(i+1) == "ns/op") ns=$i
      if ($(i+1) == "B/op") bytes=$i
      if ($(i+1) == "allocs/op") allocs=$i
    }
    if (count > 0) printf ","
    printf "{\"name\":\"%s\",\"iterations\":%s,\"nsPerOp\":%s,\"bytesPerOp\":%s,\"allocsPerOp\":%s}", name, iters, ns, bytes, allocs
    count++
  }
' "$GO_BENCH_RAW")"

GO_BENCH_MD="$(awk '
  /^Benchmark/ {
    name=$1
    iters=$2
    ns="-"; bytes="-"; allocs="-"
    for (i=3; i<=NF; i++) {
      if ($(i+1) == "ns/op") ns=$i
      if ($(i+1) == "B/op") bytes=$i
      if ($(i+1) == "allocs/op") allocs=$i
    }
    printf "| `%s` | %s | %s | %s | %s |\n", name, iters, ns, bytes, allocs
  }
' "$GO_BENCH_RAW")"

# 2. Agent binary size and idle RSS
AGENT_BIN_BYTES=0
AGENT_BIN_MIB="0.00"
AGENT_RSS_KIB=0
AGENT_RSS_MIB="0.00"
AGENT_RSS_STATUS="skipped"

if [[ "$SKIP_AGENT_RSS" -eq 0 ]]; then
  echo "==> Building agent binary and measuring idle RSS..."
  AGENT_BIN="$TMP_WORK/clouddeck-agent"
  (
    cd "$ROOT/agent"
    CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o "$AGENT_BIN" ./cmd/clouddeck-agent
  )
  AGENT_BIN_BYTES="$(wc -c < "$AGENT_BIN" | tr -d ' ')"
  AGENT_BIN_MIB="$(bytes_to_mib "$AGENT_BIN_BYTES")"

  AGENT_STATE_DIR="$TMP_WORK/agent-state"
  mkdir -p "$AGENT_STATE_DIR"
  AGENT_PORT=$((19100 + ($$ % 1000)))
  AGENT_DRY_RUN=true \
  AGENT_AUTH_TOKEN="bench-token" \
  AGENT_LISTEN="127.0.0.1:$AGENT_PORT" \
  AGENT_STATE_DIR="$AGENT_STATE_DIR" \
  "$AGENT_BIN" >"$TMP_WORK/agent.log" 2>&1 &
  AGENT_PID=$!

  READY=0
  for _ in $(seq 1 30); do
    if curl -sf "http://127.0.0.1:$AGENT_PORT/v1/health" >/dev/null 2>&1; then
      READY=1
      break
    fi
    sleep 0.2
  done

  if [[ "$READY" -eq 1 ]]; then
    sleep 1
    if [[ -r "/proc/$AGENT_PID/status" ]]; then
      AGENT_RSS_KIB="$(awk '/^VmRSS:/ {print $2}' "/proc/$AGENT_PID/status" 2>/dev/null || echo 0)"
    else
      AGENT_RSS_KIB="$(ps -o rss= -p "$AGENT_PID" 2>/dev/null | tr -d ' ' || echo 0)"
    fi
    AGENT_RSS_MIB="$(awk -v k="${AGENT_RSS_KIB:-0}" 'BEGIN { printf "%.2f", k / 1024 }')"
    if awk -v rss="${AGENT_RSS_KIB:-0}" -v limit="$((AGENT_RSS_BUDGET_MIB * 1024))" 'BEGIN { exit !(rss < limit) }'; then
      AGENT_RSS_STATUS="pass"
    else
      AGENT_RSS_STATUS="fail"
    fi
  else
    AGENT_RSS_STATUS="error"
  fi

  kill "$AGENT_PID" 2>/dev/null || true
  wait "$AGENT_PID" 2>/dev/null || true
  AGENT_PID=""
fi

# 3. Panel bundle size
if [[ "$SKIP_PANEL_BUILD" -eq 0 ]]; then
  if [[ -d "$ROOT/panel/node_modules" ]]; then
    echo "==> Building panel to measure bundle sizes..."
    (cd "$ROOT/panel" && npm run build >/dev/null)
  else
    echo "==> Skipping panel build (panel/node_modules not installed)."
  fi
fi

PANEL_STATIC_BYTES="$(dir_size_bytes "$ROOT/panel/.next/static")"
PANEL_CHUNKS_BYTES="$(dir_size_bytes "$ROOT/panel/.next/static/chunks")"
PANEL_STANDALONE_BYTES="$(dir_size_bytes "$ROOT/panel/.next/standalone")"
PANEL_STATIC_MIB="$(bytes_to_mib "$PANEL_STATIC_BYTES")"
PANEL_CHUNKS_MIB="$(bytes_to_mib "$PANEL_CHUNKS_BYTES")"
PANEL_STANDALONE_MIB="$(bytes_to_mib "$PANEL_STANDALONE_BYTES")"

# 4. Write JSON and Markdown reports
JSON_REPORT="$OUT_DIR/bench-v070.json"
MD_REPORT="$OUT_DIR/bench-v070.md"

cat > "$JSON_REPORT" <<EOF
{
  "timestamp": "$(json_escape "$TIMESTAMP")",
  "commit": "$(json_escape "$COMMIT")",
  "environment": {
    "os": "$(json_escape "$OS_INFO")",
    "cpuCores": "$(json_escape "$CPU_CORES")",
    "ramTotalMiB": $RAM_TOTAL_MIB,
    "goVersion": "$(json_escape "$GO_VERSION")",
    "nodeVersion": "$(json_escape "$NODE_VERSION")"
  },
  "agent": {
    "binaryBytes": $AGENT_BIN_BYTES,
    "binaryMiB": $AGENT_BIN_MIB,
    "idleRssKiB": ${AGENT_RSS_KIB:-0},
    "idleRssMiB": $AGENT_RSS_MIB,
    "rssBudgetMiB": $AGENT_RSS_BUDGET_MIB,
    "rssStatus": "$(json_escape "$AGENT_RSS_STATUS")"
  },
  "panel": {
    "staticBytes": $PANEL_STATIC_BYTES,
    "staticMiB": $PANEL_STATIC_MIB,
    "chunksBytes": $PANEL_CHUNKS_BYTES,
    "chunksMiB": $PANEL_CHUNKS_MIB,
    "standaloneBytes": $PANEL_STANDALONE_BYTES,
    "standaloneMiB": $PANEL_STANDALONE_MIB
  },
  "goBenchmarks": [$GO_BENCH_JSON]
}
EOF

cat > "$MD_REPORT" <<EOF
# CloudDeck v0.7.0 Benchmark Report

- **Timestamp:** $TIMESTAMP
- **Commit:** \`$COMMIT\`
- **OS:** $OS_INFO ($CPU_CORES cores, ${RAM_TOTAL_MIB} MiB RAM)
- **Toolchain:** Go \`$GO_VERSION\`, Node \`$NODE_VERSION\`

## Agent Binary & Idle Memory

| Metric | Measured | Budget | Status |
|---|---|---|---|
| Static binary size | ${AGENT_BIN_MIB} MiB (${AGENT_BIN_BYTES} B) | — | recorded |
| Idle RSS (dry-run) | ${AGENT_RSS_MIB} MiB (${AGENT_RSS_KIB:-0} KiB) | < ${AGENT_RSS_BUDGET_MIB} MiB | ${AGENT_RSS_STATUS} |

## Panel Bundle Sizes

| Artifact | Size |
|---|---|
| \`.next/static\` | ${PANEL_STATIC_MIB} MiB (${PANEL_STATIC_BYTES} B) |
| \`.next/static/chunks\` | ${PANEL_CHUNKS_MIB} MiB (${PANEL_CHUNKS_BYTES} B) |
| \`.next/standalone\` | ${PANEL_STANDALONE_MIB} MiB (${PANEL_STANDALONE_BYTES} B) |

## Go Server Benchmarks (\`./internal/server/...\`)

| Benchmark | Iterations | ns/op | B/op | allocs/op |
|---|---:|---:|---:|---:|
${GO_BENCH_MD}
EOF

echo ""
cat "$MD_REPORT"
echo "Reports written to:"
echo "  JSON: $JSON_REPORT"
echo "  Markdown: $MD_REPORT"

if [[ "$CHECK_BUDGETS" -eq 1 && "$AGENT_RSS_STATUS" == "fail" ]]; then
  echo "ERROR: Agent idle RSS (${AGENT_RSS_MIB} MiB) exceeded budget (< ${AGENT_RSS_BUDGET_MIB} MiB)" >&2
  exit 1
fi
