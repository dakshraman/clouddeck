# CloudDeck Benchmarks and Performance Budgets

This document describes how to run the CloudDeck v0.7.0 benchmark suite, the synthetic fixture sizes used, and the target performance budgets.

## Quick Commands

### Go Server Benchmarks

Run the HTTP handler benchmarks with allocation reporting from `agent/`:

```bash
cd agent
go test -bench=. -benchmem ./internal/server/...
```

To skip unit tests and run only benchmarks:

```bash
cd agent
go test -run='^$' -bench=. -benchmem ./internal/server/...
```

To collect CPU and heap allocation profiles for a specific benchmark:

```bash
cd agent
go test -run='^$' -bench=BenchmarkHandleListSites -benchmem -cpuprofile=cpu.out -memprofile=mem.out ./internal/server/...
go tool pprof -top cpu.out
go tool pprof -alloc_space -top mem.out
```

### Full Measurement Script

Run the combined measurement script from the repository root:

```bash
bash scripts/bench-v070.sh
```

The script:
1. Runs `go test -run='^$' -bench=. -benchmem ./internal/server/...`.
2. Builds a static `clouddeck-agent` binary, starts it in `AGENT_DRY_RUN=true` mode, and records binary size and idle RSS (`VmRSS`).
3. Builds `panel/` (unless `--skip-panel-build` is passed) and measures `.next/static`, `.next/static/chunks`, and `.next/standalone` bundle sizes.
4. Writes structured reports to `$TMPDIR/clouddeck-bench/bench-v070.json` and `$TMPDIR/clouddeck-bench/bench-v070.md` (override with `--out-dir`).

Common flags:
- `--out-dir DIR`: Directory for `bench-v070.json` and `bench-v070.md`.
- `--benchtime DUR`: Go benchmark duration per test (default `1s`).
- `--skip-panel-build`: Measure existing `panel/.next` without running `npm run build`.
- `--skip-agent-rss`: Skip building and running the agent binary for idle RSS measurement.
- `--check-budgets`: Exit non-zero if a measured hard budget (such as agent idle RSS) is exceeded.

## Fixture Sizes

`agent/internal/server/bench_test.go` provides:
- `BenchmarkHandleHealth`: `GET /v1/health` against a dry-run `Server`.
- `BenchmarkHandleSystem`: `GET /v1/system` against a dry-run `Server`.
- `BenchmarkHandleListSites`: `GET /v1/sites` across four disposable store fixture sizes:
  - `sites=0`
  - `sites=10`
  - `sites=100`
  - `sites=500`

Each `BenchmarkHandleListSites` sub-benchmark seeds synthetic `store.Site` records (`site-0000.example.test`, etc.) inside an isolated `b.TempDir()` and resets the benchmark timer before measuring handler execution and JSON serialization.

## Performance Budgets

Target budgets defined in [v0.7.0-performance-plan.md](v0.7.0-performance-plan.md):

| Metric | Target | Measurement |
|---|---|---|
| Go agent idle memory | `< 30 MiB` | p95 process RSS over 10 minutes after warm-up (dry-run smoke check in `scripts/bench-v070.sh`) |
| Panel idle memory | `< 100 MiB` | p95 summed RSS of production panel process tree |
| Combined idle CPU | `< 1%` of one core | CPU time delta divided by wall time over the same window |
| Cached API latency | `p95 < 50 ms` | 200 warm authenticated reads per representative endpoint through local panel |
| Dashboard initial render | `p95 < 1 s` | Navigation to first useful host or site data, excluding skeletons |
| Monitoring initial update | `p95 < 1 s` | Navigation to first real, timestamped sample with warm agent |
| Hidden-tab routine polling | `0` requests | Count requests for 60 seconds after in-flight requests settle |
| Stability | No OOM, stuck jobs, or growth | One-hour mixed-load soak followed by idle recovery |

## CI Integration

`.github/workflows/release.yml` includes a non-blocking `benchmarks` job (`continue-on-error: true`) that runs:

```bash
go test -bench=. -benchmem ./internal/server/...
```

This reports Go server benchmark timings and allocations on CI runs while preserving all existing `agent`, `panel`, `scripts`, `e2e`, and `release` jobs unchanged.
