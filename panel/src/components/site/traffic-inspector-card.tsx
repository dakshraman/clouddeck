"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Clock,
  RefreshCw,
  Search,
  ShieldBan,
  Zap,
} from "lucide-react";
import { apiFetch, apiPost } from "@/components/api";
import { shortDateTime } from "@/components/format";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";

interface RequestEntry {
  timestamp: string;
  ip: string;
  method: string;
  path: string;
  status: number;
  latencyMs: number;
  bytes: number;
  userAgent?: string;
}

interface SlowEndpoint {
  method: string;
  path: string;
  count: number;
  errorCount: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  maxLatencyMs: number;
}

interface ErrorEntry {
  timestamp: string;
  level: string;
  ip?: string;
  method?: string;
  path?: string;
  message: string;
}

interface TrafficReport {
  domain: string;
  totalRequests: number;
  error5xxCount: number;
  error4xxCount: number;
  p95LatencyMs: number;
  topSlowEndpoints: SlowEndpoint[];
  requests: RequestEntry[];
  recentErrors: ErrorEntry[];
}

interface TrafficInspectorCardProps {
  domain: string;
}

type StatusFilter = "" | "2xx" | "4xx" | "5xx";

function statusBadgeVariant(status: number): "green" | "amber" | "red" | "neutral" {
  if (status >= 500) return "red";
  if (status >= 400) return "amber";
  if (status >= 200 && status < 300) return "green";
  return "neutral";
}

export function TrafficInspectorCard({ domain }: TrafficInspectorCardProps) {
  const [report, setReport] = useState<TrafficReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusClass, setStatusClass] = useState<StatusFilter>("");
  const [minLatencyMs, setMinLatencyMs] = useState<string>("");
  const [query, setQuery] = useState<string>("");

  const [blockingIp, setBlockingIp] = useState<string | null>(null);
  const [blockedIps, setBlockedIps] = useState<Record<string, boolean>>({});
  const [blockError, setBlockError] = useState<string | null>(null);

  const loadTraffic = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusClass) params.set("statusClass", statusClass);
      if (minLatencyMs) params.set("minLatencyMs", minLatencyMs);
      if (query.trim()) params.set("q", query.trim());
      params.set("limit", "100");

      const data = await apiFetch<TrafficReport>(
        `/api/sites/${encodeURIComponent(domain)}/traffic?${params.toString()}`,
      );
      setReport(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load traffic inspector");
    } finally {
      setLoading(false);
    }
  }, [domain, statusClass, minLatencyMs, query]);

  useEffect(() => {
    void loadTraffic();
  }, [loadTraffic]);

  async function handleBlockIp(ip: string) {
    setBlockingIp(ip);
    setBlockError(null);
    try {
      await apiPost(`/api/sites/${encodeURIComponent(domain)}/security/block`, {
        ip,
        note: "Blocked via Traffic Inspector",
      });
      setBlockedIps((prev) => ({ ...prev, [ip]: true }));
    } catch (err) {
      setBlockError(err instanceof Error ? err.message : `Failed to block ${ip}`);
    } finally {
      setBlockingIp(null);
    }
  }

  return (
    <Card className="border-border">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand/10 text-brand">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <CardTitle>Live Traffic &amp; Slow-Endpoint Inspector</CardTitle>
              <Badge variant="indigo">Nginx Logs</Badge>
            </div>
            <CardDescription>
              Inspect recent requests, p95 latency, slow endpoints, and block abusive IPs in one click.
            </CardDescription>
          </div>
        </div>

        <Button
          variant="secondary"
          size="sm"
          onClick={() => void loadTraffic()}
          disabled={loading}
        >
          {loading ? <Spinner className="h-3.5 w-3.5" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Refresh
        </Button>
      </CardHeader>

      <CardBody className="space-y-5">
        {error && (
          <Alert variant="error">
            Traffic inspector error: {error}
          </Alert>
        )}

        {blockError && (
          <Alert variant="error">
            Block IP failed: {blockError}
          </Alert>
        )}

        {/* KPI Summary */}
        {loading && !report ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Requests
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {(report?.totalRequests ?? 0).toLocaleString()}
              </p>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <Clock className="h-3 w-3" aria-hidden="true" />
                p95 Latency
              </div>
              <p className="mt-1 text-2xl font-semibold tabular-nums">
                {(report?.p95LatencyMs ?? 0).toFixed(1)}{" "}
                <span className="text-xs font-normal text-muted-foreground">ms</span>
              </p>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                4xx Errors
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-amber-600 dark:text-amber-400">
                {(report?.error4xxCount ?? 0).toLocaleString()}
              </p>
            </div>

            <div className="rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                5xx Errors
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-red-600 dark:text-red-400">
                {(report?.error5xxCount ?? 0).toLocaleString()}
              </p>
            </div>
          </div>
        )}

        {/* Top Slow Endpoints */}
        {report && report.topSlowEndpoints.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Zap className="h-3.5 w-3.5 text-amber-500" aria-hidden="true" />
              Top Slow Endpoints
            </div>
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">Endpoint</th>
                    <th className="px-3 py-2 font-medium text-right">Hits</th>
                    <th className="px-3 py-2 font-medium text-right">Errors</th>
                    <th className="px-3 py-2 font-medium text-right">Avg</th>
                    <th className="px-3 py-2 font-medium text-right">p95</th>
                    <th className="px-3 py-2 font-medium text-right">Max</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {report.topSlowEndpoints.map((ep) => (
                    <tr key={`${ep.method}:${ep.path}`} className="hover:bg-muted/20">
                      <td className="px-3 py-2 font-mono">
                        <span className="mr-2 font-semibold text-muted-foreground">{ep.method}</span>
                        <span className="break-all">{ep.path}</span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{ep.count}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {ep.errorCount > 0 ? (
                          <span className="text-red-600 dark:text-red-400">{ep.errorCount}</span>
                        ) : (
                          "0"
                        )}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{ep.avgLatencyMs.toFixed(1)} ms</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">
                        {ep.p95LatencyMs.toFixed(1)} ms
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                        {ep.maxLatencyMs.toFixed(1)} ms
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Filter Controls */}
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-muted/20 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { label: "All", value: "" },
                { label: "2xx", value: "2xx" },
                { label: "4xx", value: "4xx" },
                { label: "5xx", value: "5xx" },
              ] as const
            ).map((opt) => (
              <Button
                key={opt.label}
                type="button"
                size="sm"
                variant={statusClass === opt.value ? "primary" : "secondary"}
                onClick={() => setStatusClass(opt.value)}
              >
                {opt.label}
              </Button>
            ))}

            <select
              aria-label="Minimum latency filter"
              value={minLatencyMs}
              onChange={(e) => setMinLatencyMs(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
            >
              <option value="">Any latency</option>
              <option value="100">&ge; 100 ms</option>
              <option value="500">&ge; 500 ms</option>
              <option value="1000">&ge; 1000 ms</option>
            </select>
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter path, IP, method..."
              className="h-8 pl-8 text-xs"
            />
          </div>
        </div>

        {/* Request Stream Table */}
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Time</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">Request</th>
                <th className="px-3 py-2 font-medium text-right">Latency</th>
                <th className="px-3 py-2 font-medium">Client IP</th>
                <th className="px-3 py-2 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {!report || report.requests.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    {loading ? "Loading request stream..." : "No matching requests found."}
                  </td>
                </tr>
              ) : (
                report.requests.map((req, idx) => {
                  const isBlocked = Boolean(blockedIps[req.ip]);
                  const isBlocking = blockingIp === req.ip;
                  return (
                    <tr key={`${req.timestamp}-${req.ip}-${idx}`} className="hover:bg-muted/20">
                      <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                        {shortDateTime(req.timestamp)}
                      </td>
                      <td className="px-3 py-2">
                        <Badge variant={statusBadgeVariant(req.status)}>{req.status}</Badge>
                      </td>
                      <td className="max-w-xs truncate px-3 py-2 font-mono" title={`${req.method} ${req.path}`}>
                        <span className="mr-1.5 font-semibold text-muted-foreground">{req.method}</span>
                        {req.path}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">
                        <span
                          className={
                            req.latencyMs >= 1000
                              ? "font-semibold text-red-600 dark:text-red-400"
                              : req.latencyMs >= 300
                                ? "font-medium text-amber-600 dark:text-amber-400"
                                : ""
                          }
                        >
                          {req.latencyMs.toFixed(1)} ms
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono">{req.ip}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant={isBlocked ? "secondary" : "ghost"}
                          disabled={isBlocked || isBlocking}
                          onClick={() => void handleBlockIp(req.ip)}
                          className="h-7 px-2 text-[11px]"
                        >
                          {isBlocking ? (
                            <Spinner className="h-3 w-3" />
                          ) : (
                            <ShieldBan className="h-3 w-3" aria-hidden="true" />
                          )}
                          {isBlocked ? "Blocked" : "Block IP"}
                        </Button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Recent Error Log Entries */}
        {report && report.recentErrors.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <AlertTriangle className="h-3.5 w-3.5 text-red-500" aria-hidden="true" />
              Recent Nginx Error Log ({report.recentErrors.length})
            </div>
            <div className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-muted/10 p-2.5 text-xs">
              {report.recentErrors.slice(0, 15).map((entry, idx) => (
                <div
                  key={`${entry.timestamp}-${idx}`}
                  className="flex flex-col gap-0.5 rounded border border-border/60 bg-background px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span>
                      [{entry.level}] {shortDateTime(entry.timestamp)}
                    </span>
                    {entry.ip && <span className="font-mono">{entry.ip}</span>}
                  </div>
                  <p className="break-all font-mono text-[11px] text-foreground">{entry.message}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
