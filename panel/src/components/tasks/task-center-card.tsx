"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, apiPost } from "@/components/api";
import { shortTime } from "@/components/format";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { cn } from "@/components/ui/cn";
import { AlertTriangle, CheckCircle2, Download, Layers, RefreshCw, RotateCcw, ShieldAlert, Terminal } from "lucide-react";

type BulkAction = "ssl_renew" | "cache_purge" | "backup" | "git_deploy";

interface BulkItemResult {
  domain: string;
  status: "queued" | "running" | "succeeded" | "failed" | "rejected" | "canceled";
  error?: string;
  attempt: number;
}

interface BulkJobResult {
  jobId: string;
  action: BulkAction | string;
  status: "queued" | "running" | "completed" | "partial_failure" | "failed" | "canceled";
  concurrency: number;
  total: number;
  succeeded: number;
  failed: number;
  rejected: number;
  canceled: number;
  pending: number;
  createdAt: string;
  finishedAt?: string;
  items: BulkItemResult[];
}

interface TaskLogEntry {
  at: string;
  level: "info" | "warn" | "error";
  message: string;
}

interface TaskLogSlice {
  taskId: string;
  offset: number;
  nextOffset: number;
  total: number;
  truncated: boolean;
  logs: TaskLogEntry[];
}

const ACTION_OPTIONS: { value: BulkAction; label: string; description: string }[] = [
  { value: "ssl_renew", label: "SSL Renew", description: "Renew TLS certificates for selected domains" },
  { value: "cache_purge", label: "Cache Purge", description: "Flush edge/application caches for selected domains" },
  { value: "backup", label: "Backup", description: "Create on-demand site backups" },
  { value: "git_deploy", label: "Git Deploy", description: "Trigger atomic Git deployments" },
];

function jobStatusVariant(status: string): BadgeVariant {
  switch (status) {
    case "completed":
    case "succeeded":
      return "green";
    case "partial_failure":
    case "rejected":
    case "canceled":
      return "amber";
    case "failed":
      return "red";
    case "running":
    case "queued":
      return "indigo";
    default:
      return "neutral";
  }
}

function parseDomainsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const token of raw.split(/[\s,;]+/)) {
    const clean = token.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function TaskCenterCard() {
  const [jobs, setJobs] = useState<BulkJobResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  const [action, setAction] = useState<BulkAction>("ssl_renew");
  const [domainsRaw, setDomainsRaw] = useState("");
  const [concurrency, setConcurrency] = useState(4);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [logs, setLogs] = useState<TaskLogEntry[]>([]);
  const [logOffset, setLogOffset] = useState(0);
  const [logsTruncated, setLogsTruncated] = useState(false);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const logContainerRef = useRef<HTMLDivElement>(null);

  const parsedDomains = useMemo(() => parseDomainsInput(domainsRaw), [domainsRaw]);

  const loadJobs = useCallback(async () => {
    try {
      const data = await apiFetch<{ jobs?: BulkJobResult[] }>("/api/tasks/bulk");
      const list = Array.isArray(data.jobs) ? data.jobs : [];
      setJobs(list);
      if (list.length > 0 && !selectedJobId) {
        setSelectedJobId(list[0].jobId);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load bulk jobs", {
        id: "task-center-load-error",
      });
    } finally {
      setLoading(false);
    }
  }, [selectedJobId]);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const fetchLogsIncremental = useCallback(async (taskId: string, reset = false) => {
    setLoadingLogs(true);
    try {
      const startOffset = reset ? 0 : logOffset;
      const slice = await apiFetch<TaskLogSlice>(
        `/api/tasks/bulk?logsFor=${encodeURIComponent(taskId)}&offset=${startOffset}`,
      );
      setLogs((prev) => (reset ? slice.logs : [...prev, ...slice.logs]));
      setLogOffset(slice.nextOffset);
      setLogsTruncated(slice.truncated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to stream task logs");
    } finally {
      setLoadingLogs(false);
    }
  }, [logOffset]);

  useEffect(() => {
    if (!selectedJobId) return;
    setLogs([]);
    setLogOffset(0);
    setLogsTruncated(false);
    void fetchLogsIncremental(selectedJobId, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedJobId]);

  useEffect(() => {
    const el = logContainerRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length]);

  async function handleRunBulk() {
    if (parsedDomains.length === 0) {
      toast.error("Enter at least one target domain");
      return;
    }
    setSubmitting(true);
    try {
      const result = await apiPost<BulkJobResult>("/api/tasks/bulk", {
        action,
        domains: parsedDomains,
        concurrency,
      });
      setJobs((prev) => [result, ...prev.filter((j) => j.jobId !== result.jobId)]);
      setSelectedJobId(result.jobId);
      setConfirmOpen(false);
      if (result.status === "completed") {
        toast.success(`Bulk ${action} completed for ${result.succeeded} domain(s)`);
      } else {
        toast.warning(
          `Bulk ${action}: ${result.succeeded} succeeded, ${result.failed} failed, ${result.rejected} rejected`,
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Bulk operation failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRetryFailed(jobId: string) {
    setRetryingJobId(jobId);
    try {
      const updated = await apiPost<BulkJobResult>("/api/tasks/bulk", {
        action: "retry",
        jobId,
      });
      setJobs((prev) => prev.map((j) => (j.jobId === updated.jobId ? updated : j)));
      setSelectedJobId(updated.jobId);
      void fetchLogsIncremental(updated.jobId, false);
      toast.success(`Retried failed items: ${updated.succeeded}/${updated.total} succeeded`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetryingJobId(null);
    }
  }

  function handleDownloadLogs() {
    if (!selectedJobId || logs.length === 0) return;
    const text = logs
      .map((l) => `[${l.at}] [${l.level.toUpperCase()}] ${l.message}`)
      .join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${selectedJobId}.log`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const selectedJob = jobs.find((j) => j.jobId === selectedJobId) ?? null;

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-brand" />
            Task Center &amp; Bulk Operations
          </CardTitle>
          <CardDescription>
            Run bounded-concurrency site operations with per-target authorization, partial-failure summaries, and redacted logs.
          </CardDescription>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void loadJobs()} disabled={loading}>
          <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          Refresh
        </Button>
      </CardHeader>

      <CardBody className="space-y-6">
        {/* Bulk Action Composer */}
        <div className="rounded-xl border border-border bg-muted/30 p-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="bulk-action">Action</Label>
              <select
                id="bulk-action"
                value={action}
                onChange={(e) => {
                  setAction(e.target.value as BulkAction);
                  setConfirmOpen(false);
                }}
                className="h-9 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              >
                {ACTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="bulk-domains">Target Domains (comma, space, or newline separated)</Label>
              <Input
                id="bulk-domains"
                value={domainsRaw}
                onChange={(e) => {
                  setDomainsRaw(e.target.value);
                  setConfirmOpen(false);
                }}
                placeholder="example.com, app.example.com"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1.5 w-40">
              <Label htmlFor="bulk-concurrency">Concurrency (1–16)</Label>
              <Input
                id="bulk-concurrency"
                type="number"
                min={1}
                max={16}
                value={concurrency}
                onChange={(e) => setConcurrency(Math.max(1, Math.min(16, Number(e.target.value) || 1)))}
              />
            </div>

            <div className="flex items-center gap-2">
              {parsedDomains.length > 0 ? (
                <span className="text-xs text-muted-foreground">
                  {parsedDomains.length} target(s) selected
                </span>
              ) : null}
              {!confirmOpen ? (
                <Button
                  size="sm"
                  disabled={parsedDomains.length === 0 || submitting}
                  onClick={() => setConfirmOpen(true)}
                >
                  Preview &amp; Confirm
                </Button>
              ) : (
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setConfirmOpen(false)} disabled={submitting}>
                    Cancel
                  </Button>
                  <Button size="sm" loading={submitting} onClick={() => void handleRunBulk()}>
                    Confirm {action} ({parsedDomains.length})
                  </Button>
                </div>
              )}
            </div>
          </div>

          {confirmOpen && parsedDomains.length > 0 ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-300">
              Selection preview ({parsedDomains.length}): {parsedDomains.join(", ")} — max {concurrency} concurrent.
            </div>
          ) : null}
        </div>

        {/* Recent Bulk Jobs */}
        <div className="space-y-3">
          <h3 className="text-sm font-medium text-foreground">Recent Bulk Jobs</h3>
          {loading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
              <Spinner size={14} /> Loading bulk jobs…
            </div>
          ) : jobs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No bulk jobs recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {jobs.map((job) => (
                <div
                  key={job.jobId}
                  className={cn(
                    "rounded-xl border p-3 transition-colors",
                    selectedJobId === job.jobId
                      ? "border-brand/50 bg-brand/5"
                      : "border-border bg-background hover:bg-muted/30",
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedJobId(job.jobId)}
                      className="flex items-center gap-2 text-left"
                    >
                      <span className="font-mono text-xs text-muted-foreground">{job.jobId}</span>
                      <span className="text-sm font-medium text-foreground">{job.action}</span>
                      <Badge variant={jobStatusVariant(job.status)}>{job.status}</Badge>
                    </button>

                    <div className="flex items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" /> {job.succeeded}/{job.total}
                      </span>
                      {job.failed > 0 ? (
                        <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400">
                          <AlertTriangle className="h-3.5 w-3.5" /> {job.failed} failed
                        </span>
                      ) : null}
                      {job.rejected > 0 ? (
                        <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-400">
                          <ShieldAlert className="h-3.5 w-3.5" /> {job.rejected} rejected
                        </span>
                      ) : null}
                      {job.failed > 0 ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={retryingJobId === job.jobId}
                          onClick={() => void handleRetryFailed(job.jobId)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Retry Failed Only
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {selectedJob?.jobId === job.jobId && job.items.length > 0 ? (
                    <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
                      {job.items.map((item) => (
                        <div
                          key={item.domain}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-2.5 py-1.5 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-mono text-foreground">{item.domain}</span>
                            {item.error ? (
                              <p className="truncate text-[11px] text-red-600 dark:text-red-400">{item.error}</p>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[11px] text-muted-foreground">#{item.attempt}</span>
                            <Badge variant={jobStatusVariant(item.status)}>{item.status}</Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Bounded Redacted Log Viewer */}
        {selectedJobId ? (
          <div className="overflow-hidden rounded-xl border border-border bg-muted/50">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <Terminal className="h-3.5 w-3.5 text-brand" />
                Logs for <span className="font-mono">{selectedJobId}</span>
                <span className="text-muted-foreground">(offset {logOffset})</span>
                {logsTruncated ? <Badge variant="amber">Truncated</Badge> : null}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={loadingLogs}
                  onClick={() => void fetchLogsIncremental(selectedJobId, false)}
                >
                  <RefreshCw className={cn("h-3.5 w-3.5", loadingLogs && "animate-spin")} />
                  Resume
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={logs.length === 0}
                  onClick={handleDownloadLogs}
                >
                  <Download className="h-3.5 w-3.5" />
                  Download
                </Button>
              </div>
            </div>

            {logsTruncated ? (
              <div className="border-b border-amber-500/20 bg-amber-500/10 px-4 py-1.5 text-[11px] text-amber-900 dark:text-amber-300">
                Log slice bounded to protect browser memory. Click Resume to fetch newer lines.
              </div>
            ) : null}

            <div
              ref={logContainerRef}
              className="max-h-64 overflow-y-auto px-4 py-3 font-mono text-xs leading-5"
            >
              {logs.length === 0 ? (
                <p className="text-muted-foreground">No log lines available.</p>
              ) : (
                logs.map((entry, idx) => (
                  <div key={idx} className="flex gap-3">
                    <span className="shrink-0 text-muted-foreground/60">{shortTime(entry.at)}</span>
                    <span
                      className={cn(
                        "min-w-0 break-words",
                        entry.level === "error"
                          ? "text-red-700 dark:text-red-400"
                          : entry.level === "warn"
                            ? "text-amber-800 dark:text-amber-400"
                            : "text-foreground/85",
                      )}
                    >
                      {entry.message}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
