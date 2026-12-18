"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { SiteResourceStat } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty-state";
import { toast } from "@/components/ui/toaster";
import { formatBytes, relativeTime, titleCase } from "@/components/format";
import { cn } from "@/components/ui/cn";
import { Globe, RefreshCw, Search } from "lucide-react";

interface TabsWebsitesProps {
  refreshTick: number;
}

type SitesApiResponse = SiteResourceStat[] | { sites?: SiteResourceStat[] };

function statusBadgeVariant(status: string): BadgeVariant {
  const s = status.toLowerCase();
  if (s === "active" || s === "up" || s === "healthy" || s === "online") return "green";
  if (s === "degraded" || s === "provisioning" || s === "warning") return "amber";
  return "red";
}

function uptimeTone(uptime: number): string {
  if (uptime >= 99.5) return "text-emerald-700 dark:text-emerald-400";
  if (uptime >= 95) return "text-amber-700 dark:text-amber-400";
  return "text-red-700 dark:text-red-400";
}

export function TabsWebsites({ refreshTick }: TabsWebsitesProps) {
  const [sites, setSites] = useState<SiteResourceStat[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");

  const loadSites = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<SitesApiResponse>("/api/monitoring/sites");
      const list = Array.isArray(res) ? res : (res.sites ?? []);
      setSites(list);
      toast.dismiss("monitoring-sites-error");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load website metrics", {
        id: "monitoring-sites-error",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSites(sites !== null);
  }, [loadSites, refreshTick]);

  const filtered = useMemo(() => {
    if (!sites) return [];
    const q = query.trim().toLowerCase();
    if (!q) return sites;
    return sites.filter(
      (site) => site.domain.toLowerCase().includes(q) || site.status.toLowerCase().includes(q),
    );
  }, [sites, query]);

  const summary = useMemo(() => {
    if (!sites || sites.length === 0) {
      return { total: 0, healthy: 0, avgUptime: 0, totalErrors: 0, totalRam: 0, totalDisk: 0 };
    }
    let healthy = 0;
    let uptimeSum = 0;
    let totalErrors = 0;
    let totalRam = 0;
    let totalDisk = 0;
    for (const s of sites) {
      const st = s.status.toLowerCase();
      if (st === "active" || st === "up" || st === "healthy" || st === "online") {
        healthy += 1;
      }
      uptimeSum += s.uptimePercent;
      totalErrors += s.httpErrors;
      totalRam += s.memoryBytes;
      totalDisk += s.diskBytes;
    }
    return {
      total: sites.length,
      healthy,
      avgUptime: uptimeSum / sites.length,
      totalErrors,
      totalRam,
      totalDisk,
    };
  }, [sites]);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Monitored sites</p>
          <p className="mt-1.5 text-2xl font-medium tabular-nums text-foreground">
            {sites ? summary.total : "—"}
          </p>
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            {sites ? `${summary.healthy} healthy` : "Loading…"}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Average uptime</p>
          <p
            className={cn(
              "mt-1.5 text-2xl font-medium tabular-nums",
              sites && sites.length > 0 ? uptimeTone(summary.avgUptime) : "text-foreground",
            )}
          >
            {sites && sites.length > 0 ? `${summary.avgUptime.toFixed(2)}%` : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Across hosted domains</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">HTTP 4xx/5xx errors</p>
          <p
            className={cn(
              "mt-1.5 text-2xl font-medium tabular-nums",
              summary.totalErrors > 0 ? "text-amber-700 dark:text-amber-400" : "text-foreground",
            )}
          >
            {sites ? summary.totalErrors.toLocaleString() : "—"}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Recent error responses</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Site footprint</p>
          <p className="mt-1.5 text-2xl font-medium tabular-nums text-foreground">
            {sites ? formatBytes(summary.totalDisk) : "—"}
          </p>
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            {sites ? `${formatBytes(summary.totalRam)} RAM allocated` : "Loading…"}
          </p>
        </Card>
      </div>

      <Card className="overflow-hidden">
        <CardHeader className="flex-wrap items-center gap-3 pb-4">
          <div className="min-w-0">
            <CardTitle>Per-site resource &amp; uptime</CardTitle>
            <CardDescription>CPU, memory, disk usage, response latency, and HTTP error counts.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative w-56">
              <Search
                size={14}
                aria-hidden="true"
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter domains…"
                aria-label="Filter domains"
                className="h-8 pl-8 text-xs"
              />
            </div>
            <Button
              variant="outline"
              size="icon-sm"
              disabled={loading}
              aria-label="Refresh site metrics"
              onClick={() => void loadSites(false)}
            >
              <RefreshCw size={14} className={loading ? "motion-safe:animate-spin" : ""} />
            </Button>
          </div>
        </CardHeader>

        {loading && !sites ? (
          <div className="space-y-3 border-t border-border p-5">
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
            <Skeleton className="h-9" />
          </div>
        ) : sites && sites.length === 0 ? (
          <div className="border-t border-border p-6">
            <EmptyState
              icon={Globe}
              title="No sites hosted"
              description="Create a site to track its CPU, memory, disk, and HTTP uptime metrics."
            />
          </div>
        ) : (
          <div className="overflow-x-auto border-t border-border">
            <table aria-label="Website resource consumption" className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] text-muted-foreground">
                  <th scope="col" className="px-5 py-3 font-medium">
                    Domain
                  </th>
                  <th scope="col" className="px-3 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    CPU
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    RAM
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    Disk
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    Uptime
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    Avg latency
                  </th>
                  <th scope="col" className="px-3 py-3 text-right font-medium">
                    HTTP errors
                  </th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">
                    Last check
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-5 py-8 text-center text-xs text-muted-foreground">
                      No domains match &ldquo;{query}&rdquo;.
                    </td>
                  </tr>
                ) : (
                  filtered.map((site) => (
                    <tr
                      key={site.domain}
                      className="border-b border-border/60 last:border-0 hover:bg-muted/30"
                    >
                      <td className="px-5 py-3 font-mono text-xs font-medium text-foreground">
                        {site.domain}
                      </td>
                      <td className="px-3 py-3">
                        <Badge variant={statusBadgeVariant(site.status)}>
                          {titleCase(site.status)}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                        {site.cpuPercent.toFixed(1)}%
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                        {formatBytes(site.memoryBytes)}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                        {formatBytes(site.diskBytes)}
                      </td>
                      <td
                        className={cn(
                          "px-3 py-3 text-right font-mono text-xs font-medium tabular-nums",
                          uptimeTone(site.uptimePercent),
                        )}
                      >
                        {site.uptimePercent.toFixed(2)}%
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {Math.round(site.avgResponseMs)} ms
                      </td>
                      <td
                        className={cn(
                          "px-3 py-3 text-right font-mono text-xs tabular-nums",
                          site.httpErrors > 0
                            ? "font-medium text-red-700 dark:text-red-400"
                            : "text-muted-foreground",
                        )}
                      >
                        {site.httpErrors.toLocaleString()}
                      </td>
                      <td className="px-5 py-3 text-right text-xs tabular-nums text-muted-foreground">
                        {site.lastCheckedAt ? relativeTime(site.lastCheckedAt) : "—"}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
