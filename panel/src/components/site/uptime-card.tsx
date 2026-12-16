"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, CheckCircle2, Lock, Play, XCircle } from "lucide-react";
import { apiFetch, apiPost } from "@/components/api";
import { shortDateTime } from "@/components/format";
import { toast } from "@/components/ui/toaster";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";

interface CheckRecord {
  timestamp: string;
  statusCode: number;
  latencyMs: number;
  up: boolean;
  error?: string;
}

interface SiteUptimeReport {
  domain: string;
  up: boolean;
  status: "up" | "down" | "unknown";
  uptimePercent: number;
  sslDaysLeft?: number | null;
  lastChecked?: string | null;
  checks: CheckRecord[];
}

interface UptimeCardProps {
  domain: string;
}

export function UptimeCard({ domain }: UptimeCardProps) {
  const [report, setReport] = useState<SiteUptimeReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);

  const endpoint = `/api/sites/${encodeURIComponent(domain)}/uptime`;

  const loadUptime = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<SiteUptimeReport>(endpoint);
      setReport(data);
    } catch (err) {
      toast.error("Failed to load uptime report", {
        id: `site-uptime-${domain}`,
        description: err instanceof Error ? err.message : "Could not fetch uptime report",
      });
    } finally {
      setLoading(false);
    }
  }, [endpoint, domain]);

  useEffect(() => {
    void loadUptime();
  }, [loadUptime]);

  async function handleCheckNow() {
    setChecking(true);
    try {
      const data = await apiPost<SiteUptimeReport>(endpoint, {});
      setReport(data);
      const latestCheck = data.checks.length > 0 ? data.checks[data.checks.length - 1] : null;
      if (data.up) {
        toast.success("Endpoint is operational", {
          description: latestCheck ? `${domain} responded in ${latestCheck.latencyMs}ms` : domain,
        });
      } else {
        toast.error("Endpoint probe failed", {
          description: latestCheck?.error ?? `HTTP ${latestCheck?.statusCode || "ERR"}`,
        });
      }
    } catch (err) {
      toast.error("Health probe failed", {
        description: err instanceof Error ? err.message : "Could not run health probe",
      });
    } finally {
      setChecking(false);
    }
  }

  const checks = report?.checks ?? [];
  const maxLatency = Math.max(...checks.map((c) => c.latencyMs), 1);
  const latest = checks.length > 0 ? checks[checks.length - 1] : null;

  return (
    <Card className="border-border">
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500">
            <Activity className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <CardTitle>Uptime &amp; endpoint health</CardTitle>
              {report?.status === "up" && (
                <Badge variant="green">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  Operational
                </Badge>
              )}
              {report?.status === "down" && (
                <Badge variant="red">
                  <XCircle className="h-3 w-3" aria-hidden="true" />
                  Down
                </Badge>
              )}
              {(!report || report.status === "unknown") && (
                <Badge variant="neutral">Pending</Badge>
              )}
            </div>
            <CardDescription>
              60-second HTTP/HTTPS probe history (last 30 checks) and SSL certificate expiry.
            </CardDescription>
          </div>
        </div>

        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void handleCheckNow()}
          disabled={checking}
        >
          {checking ? <Spinner className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          Check Now
        </Button>
      </CardHeader>

      <CardBody className="space-y-4">
        {loading && !report ? (
          <div className="space-y-3">
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Uptime (Last 30)
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {checks.length > 0 ? `${report?.uptimePercent.toFixed(1)}%` : "—"}
                </p>
              </div>

              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Latest Response
                </p>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {latest ? (
                    <>
                      {latest.latencyMs}{" "}
                      <span className="text-xs font-normal text-muted-foreground">
                        ms (HTTP {latest.statusCode || "ERR"})
                      </span>
                    </>
                  ) : (
                    "—"
                  )}
                </p>
              </div>

              <div className="rounded-lg border border-border bg-muted/20 p-3">
                <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  SSL Expiry
                </div>
                <p className="mt-1 text-2xl font-semibold tabular-nums">
                  {report?.sslDaysLeft !== undefined && report?.sslDaysLeft !== null ? (
                    <span
                      className={
                        report.sslDaysLeft <= 14
                          ? "text-amber-600 dark:text-amber-400"
                          : ""
                      }
                    >
                      {report.sslDaysLeft}d left
                    </span>
                  ) : (
                    <span className="text-sm font-normal text-muted-foreground">N/A</span>
                  )}
                </p>
              </div>
            </div>

            {/* Latency History Bars */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Latency History ({checks.length}/30 checks)</span>
                {report?.lastChecked && (
                  <span>Last checked {shortDateTime(report.lastChecked)}</span>
                )}
              </div>

              {checks.length === 0 ? (
                <div className="flex h-20 items-center justify-center rounded-lg border border-dashed border-border text-xs text-muted-foreground">
                  No probes recorded yet. Click &ldquo;Check Now&rdquo; to run an immediate check.
                </div>
              ) : (
                <div
                  className="flex h-20 items-end gap-1 rounded-lg border border-border bg-muted/10 p-2"
                  role="img"
                  aria-label="Latency history bar chart"
                >
                  {checks.map((c, idx) => {
                    const pct = Math.max(15, Math.round((c.latencyMs / maxLatency) * 100));
                    const title = `${shortDateTime(c.timestamp)} • ${c.up ? "UP" : "DOWN"} • HTTP ${c.statusCode || 0} • ${c.latencyMs}ms${c.error ? ` (${c.error})` : ""}`;
                    return (
                      <div
                        key={`${c.timestamp}-${idx}`}
                        title={title}
                        className="flex h-full flex-1 items-end"
                      >
                        <div
                          style={{ height: `${pct}%` }}
                          className={`w-full rounded-sm transition-all ${
                            c.up
                              ? "bg-emerald-500/80 hover:bg-emerald-500"
                              : "bg-red-500/85 hover:bg-red-500"
                          }`}
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
