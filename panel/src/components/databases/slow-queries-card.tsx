"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, Database, RefreshCw, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/components/api";
import { EmptyState } from "@/components/empty-state";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export interface SlowQuerySummary {
  fingerprint: string;
  engine: "mysql" | "postgres" | string;
  database: string;
  count: number;
  avgDurationMs: number;
  maxDurationMs: number;
  lastSeenAt?: string;
}

export interface SlowQueryReport {
  available: boolean;
  reason?: string;
  queries: SlowQuerySummary[];
  window: string;
  dryRun?: boolean;
}

export interface SlowQueriesCardProps {
  defaultEngine?: "all" | "mysql" | "postgres";
  defaultWindow?: "1h" | "6h" | "24h" | "7d";
}

function formatMs(ms: number): string {
  if (!Number.isFinite(ms)) return "—";
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`;
  return `${ms.toFixed(1)} ms`;
}

function durationBadgeVariant(avgMs: number): "neutral" | "amber" | "red" {
  if (avgMs >= 500) return "red";
  if (avgMs >= 150) return "amber";
  return "neutral";
}

export function SlowQueriesCard({
  defaultEngine = "all",
  defaultWindow = "24h",
}: SlowQueriesCardProps) {
  const [engine, setEngine] = useState<"all" | "mysql" | "postgres">(defaultEngine);
  const [windowRange, setWindowRange] = useState<"1h" | "6h" | "24h" | "7d">(defaultWindow);
  const [report, setReport] = useState<SlowQueryReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        window: windowRange,
        limit: "25",
      });
      if (engine !== "all") {
        params.set("engine", engine);
      }
      const data = await apiFetch<SlowQueryReport>(
        `/api/databases/slow-queries?${params.toString()}`,
        { signal },
      );
      setReport(data);
    } catch (err) {
      if ((err as Error)?.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to load slow query diagnostics");
    } finally {
      setLoading(false);
    }
  }, [engine, windowRange]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Activity size={16} className="text-brand" aria-hidden="true" />
            <CardTitle>Slow Query Diagnostics</CardTitle>
            <Badge variant="neutral" className="gap-1">
              <ShieldCheck size={11} aria-hidden="true" />
              Redacted
            </Badge>
          </div>
          <CardDescription>
            Normalized SQL fingerprints with literals stripped. No raw credentials or row values are displayed.
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Database engine filter"
            value={engine}
            onChange={(e) => setEngine(e.target.value as "all" | "mysql" | "postgres")}
            className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
          >
            <option value="all">All engines</option>
            <option value="mysql">MySQL / MariaDB</option>
            <option value="postgres">PostgreSQL</option>
          </select>

          <select
            aria-label="Time window"
            value={windowRange}
            onChange={(e) => setWindowRange(e.target.value as "1h" | "6h" | "24h" | "7d")}
            className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
          >
            <option value="1h">Last 1h</option>
            <option value="6h">Last 6h</option>
            <option value="24h">Last 24h</option>
            <option value="7d">Last 7d</option>
          </select>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : undefined} aria-hidden="true" />
            Refresh
          </Button>
        </div>
      </CardHeader>

      <CardBody>
        {loading && !report ? (
          <div className="space-y-2.5">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : error ? (
          <Alert variant="error">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <span>{error}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
                Retry
              </Button>
            </div>
          </Alert>
        ) : report && !report.available ? (
          <Alert variant="info">
            <div className="space-y-1.5">
              <p className="font-medium">Slow query telemetry is currently unavailable</p>
              {report.reason ? <p className="text-xs opacity-90">{report.reason}</p> : null}
              <p className="text-xs opacity-80">
                Enable <code className="font-mono">performance_schema</code> in MySQL/MariaDB or install{" "}
                <code className="font-mono">pg_stat_statements</code> in PostgreSQL to collect normalized query digests.
              </p>
            </div>
          </Alert>
        ) : !report || report.queries.length === 0 ? (
          <EmptyState
            icon={Database}
            title="No slow queries recorded"
            description={`No aggregated slow query digests were found for the ${report?.window ?? windowRange} window.`}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Normalized Fingerprint</th>
                  <th className="px-3 py-2 font-medium">Engine</th>
                  <th className="px-3 py-2 font-medium">Database</th>
                  <th className="px-3 py-2 text-right font-medium">Count</th>
                  <th className="px-3 py-2 text-right font-medium">Avg</th>
                  <th className="pl-3 py-2 text-right font-medium">Max</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {report.queries.map((q, idx) => (
                  <tr key={`${q.engine}-${q.database}-${idx}`} className="align-top hover:bg-muted/30">
                    <td className="max-w-xl py-2.5 pr-3">
                      <code className="block break-all font-mono text-[11px] leading-relaxed text-foreground">
                        {q.fingerprint}
                      </code>
                      {q.lastSeenAt ? (
                        <span className="mt-1 block text-[11px] text-muted-foreground">
                          Last seen {new Date(q.lastSeenAt).toLocaleString()}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <Badge variant={q.engine === "postgres" ? "indigo" : "neutral"}>
                        {q.engine === "postgres" ? "PostgreSQL" : "MySQL"}
                      </Badge>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap font-mono text-[11px] text-muted-foreground">
                      {q.database || "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-foreground">
                      {q.count.toLocaleString()}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      <Badge variant={durationBadgeVariant(q.avgDurationMs)}>
                        {formatMs(q.avgDurationMs)}
                      </Badge>
                    </td>
                    <td className="pl-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {formatMs(q.maxDurationMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
