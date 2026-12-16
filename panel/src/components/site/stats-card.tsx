"use client";

import { useCallback, useEffect, useState } from "react";
import type { SiteStats } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { toast } from "@/components/ui/toaster";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { formatBytes } from "@/components/format";

const DAY_OPTIONS = [7, 30, 90] as const;

export function StatsCard({ domain }: { domain: string }) {
  const [days, setDays] = useState<(typeof DAY_OPTIONS)[number]>(7);
  const [stats, setStats] = useState<SiteStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const data = await apiFetch<SiteStats>(
        `/api/sites/${encodeURIComponent(domain)}/stats?days=${days}`,
      );
      setStats(data);
    } catch (error) {
      setLoadFailed(true);
      toast.error("Failed to load traffic stats", {
        id: `site-stats-${domain}`,
        description: error instanceof Error ? error.message : "Could not fetch traffic stats",
      });
    } finally {
      setLoading(false);
    }
  }, [domain, days]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxRequests =
    stats === null ? 1 : Math.max(1, ...stats.perDay.map((day) => day.requests));

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Traffic stats</CardTitle>
          <CardDescription>
            Requests and bytes parsed from the site&apos;s combined access log.
          </CardDescription>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Label htmlFor="stats-days">Days</Label>
          <div className="w-24">
            <Select
              id="stats-days"
              value={String(days)}
              onChange={(event) =>
                setDays(Number(event.target.value) as (typeof DAY_OPTIONS)[number])
              }
              disabled={loading}
            >
              {DAY_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardBody className="grid gap-5">
        {loadFailed ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
            <span>Unable to load traffic stats.</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : loading || stats === null ? (
          <div className="grid gap-3">
            <Skeleton className="h-14" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        ) : (
          <>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Requests</dt>
                <dd className="mt-1 text-2xl font-medium tabular-nums text-foreground">
                  {stats.requests.toLocaleString()}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Data served</dt>
                <dd className="mt-1 text-2xl font-medium tabular-nums text-foreground">
                  {formatBytes(stats.bytes)}
                </dd>
              </div>
            </dl>

            <div>
              <h3 className="text-xs font-medium text-muted-foreground">
                Per day
              </h3>
              {stats.perDay.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">No traffic recorded in this period.</p>
              ) : (
                <div className="mt-3 grid gap-2.5">
                  {stats.perDay.map((day) => (
                    <div key={day.date}>
                      <div className="flex items-baseline justify-between gap-3 text-xs">
                        <span className="font-mono text-muted-foreground">{day.date}</span>
                        <span className="text-muted-foreground">
                          {day.requests.toLocaleString()} req · {formatBytes(day.bytes)}
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-brand"
                          style={{ width: `${(day.requests / maxRequests) * 100}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="text-xs font-medium text-muted-foreground">
                Top paths
              </h3>
              {stats.topPaths.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">No path data for this period.</p>
              ) : (
                <ol className="mt-3 grid gap-2">
                  {stats.topPaths.map((entry, index) => (
                    <li
                      key={`${entry.path}-${index}`}
                      className="flex items-start justify-between gap-3 text-sm"
                    >
                      <span className="min-w-0 text-muted-foreground">
                        <span className="mr-2 font-mono text-xs text-muted-foreground/60">
                          {String(index + 1).padStart(2, "0")}
                        </span>
                        <span className="break-all font-mono text-xs text-foreground/80">
                          {entry.path}
                        </span>
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {entry.requests.toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </CardBody>
    </Card>
  );
}
