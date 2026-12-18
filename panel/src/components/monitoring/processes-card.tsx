"use client";

import { Fragment, useMemo, useState } from "react";
import styles from "./processes.module.css";
import type { ProcessInfo, ProcessListResponse } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/components/ui/cn";
import { formatBytes, shortTime } from "@/components/format";
import { ChevronDown, ChevronRight, Search, X } from "lucide-react";

export type ProcessSort = "cpu" | "mem" | "pid";
export type ProcessScopeFilter = "all" | "killable" | "protected";

interface ProcessesCardProps {
  data: ProcessListResponse | null;
  loading: boolean;
  sort: ProcessSort;
  onSortChange: (sort: ProcessSort) => void;
  killingPid: number | null;
  onKill: (process: ProcessInfo) => void;
}

function toneClass(percent: number): string {
  if (percent >= 90) return "text-red-700 dark:text-red-400 font-medium";
  if (percent >= 70) return "text-amber-800 dark:text-amber-400 font-medium";
  return "text-foreground";
}

export function ProcessesCard({
  data,
  loading,
  sort,
  onSortChange,
  killingPid,
  onKill,
}: ProcessesCardProps) {
  const [query, setQuery] = useState("");
  const [userFilter, setUserFilter] = useState<string>("all");
  const [scopeFilter, setScopeFilter] = useState<ProcessScopeFilter>("all");
  const [expandedPid, setExpandedPid] = useState<number | null>(null);

  const users = useMemo(() => {
    if (!data) return [];
    const set = new Set<string>();
    for (const p of data.processes) {
      if (p.user) set.add(p.user);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [data]);

  const filteredProcesses = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const list = data.processes.filter((proc) => {
      if (userFilter !== "all" && proc.user !== userFilter) return false;
      if (scopeFilter === "killable" && !proc.killable) return false;
      if (scopeFilter === "protected" && proc.killable) return false;
      if (!q) return true;
      return (
        proc.command.toLowerCase().includes(q) ||
        proc.user.toLowerCase().includes(q) ||
        String(proc.pid).includes(q)
      );
    });

    return [...list].sort((a, b) => {
      if (sort === "pid") return a.pid - b.pid;
      if (sort === "mem") return b.memoryPercent - a.memoryPercent || b.rssBytes - a.rssBytes;
      return b.cpuPercent - a.cpuPercent || b.memoryPercent - a.memoryPercent;
    });
  }, [data, query, userFilter, scopeFilter, sort]);

  const hasFilters = query.trim().length > 0 || userFilter !== "all" || scopeFilter !== "all";

  const countLabel = data
    ? hasFilters
      ? `${filteredProcesses.length} matching of ${data.processes.length} sampled (${data.totalProcesses} total)`
      : data.totalProcesses > data.processes.length
        ? `Top ${data.processes.length} of ${data.totalProcesses} processes`
        : `${data.totalProcesses} ${data.totalProcesses === 1 ? "process" : "processes"}`
    : "Live process resource use";

  return (
    <Card className="overflow-hidden">
      <CardHeader className="flex-col items-stretch gap-3 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>Processes</CardTitle>
            <CardDescription className="tabular-nums">
              {countLabel}
              {data ? ` · updated ${shortTime(data.sampledAt)}` : ""}
            </CardDescription>
          </div>
          <div
            className="inline-flex shrink-0 items-center rounded-lg border border-border bg-background/50 p-0.5"
            role="group"
            aria-label="Sort processes"
          >
            {(
              [
                { value: "cpu", label: "CPU" },
                { value: "mem", label: "Memory" },
                { value: "pid", label: "PID" },
              ] as const
            ).map((item) => (
              <button
                key={item.value}
                type="button"
                aria-pressed={sort === item.value}
                onClick={() => onSortChange(item.value)}
                className={cn(
                  "rounded-md px-3 py-1 text-xs font-medium transition-colors",
                  sort === item.value
                    ? "bg-secondary text-secondary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search
              size={14}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search command, user, or PID…"
              aria-label="Search processes"
              className="h-8 pl-8 pr-8 text-xs"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <X size={13} />
              </button>
            ) : null}
          </div>

          <select
            aria-label="Filter by user"
            value={userFilter}
            onChange={(e) => setUserFilter(e.target.value)}
            className="h-8 rounded-lg border border-input bg-input/40 px-2.5 text-xs text-foreground focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
          >
            <option value="all">All users</option>
            {users.map((user) => (
              <option key={user} value={user}>
                {user}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by process state"
            value={scopeFilter}
            onChange={(e) => setScopeFilter(e.target.value as ProcessScopeFilter)}
            className="h-8 rounded-lg border border-input bg-input/40 px-2.5 text-xs text-foreground focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30"
          >
            <option value="all">All states</option>
            <option value="killable">Killable</option>
            <option value="protected">System / protected</option>
          </select>

          {hasFilters ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setQuery("");
                setUserFilter("all");
                setScopeFilter("all");
              }}
            >
              Reset
            </Button>
          ) : null}
        </div>
      </CardHeader>

      {loading && !data ? (
        <div className="border-t border-border px-5 py-4">
          <div className="space-y-3">
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
            <Skeleton className="h-8" />
          </div>
        </div>
      ) : null}

      {data ? (
        <div className={cn(styles.container, "overflow-x-auto border-t border-border")}>
          <table aria-label="Processes" className={cn(styles.table, "w-full text-sm")}>
            <thead>
              <tr className="border-b border-border text-left text-[11px] text-muted-foreground">
                <th scope="col" className="w-24 px-5 py-3 font-medium">
                  PID
                </th>
                <th scope="col" className="px-3 py-3 font-medium">
                  Command
                </th>
                <th scope="col" className="w-32 px-3 py-3 font-medium">
                  User
                </th>
                <th scope="col" className="w-24 px-3 py-3 text-right font-medium">
                  <span className="block">CPU</span>
                  <span className="block text-[10px] font-normal text-muted-foreground">per core</span>
                </th>
                <th scope="col" className="w-36 px-3 py-3 text-right font-medium">
                  <span className="block">Memory</span>
                  <span className="block text-[10px] font-normal text-muted-foreground">of host</span>
                </th>
                <th scope="col" className="w-24 px-5 py-3 text-right font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filteredProcesses.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-8 text-center text-sm text-muted-foreground">
                    {hasFilters ? "No processes match the current filters." : "No processes reported."}
                  </td>
                </tr>
              ) : (
                filteredProcesses.map((process) => {
                  const isExpanded = expandedPid === process.pid;
                  return (
                    <Fragment key={process.pid}>
                      <tr
                        className={cn(
                          "cursor-pointer border-b border-border/60 transition-colors last:border-0 hover:bg-muted/30",
                          isExpanded && "bg-muted/30",
                        )}
                        onClick={() => setExpandedPid(isExpanded ? null : process.pid)}
                      >
                        <td className="px-5 py-2.5 font-mono text-xs tabular-nums text-muted-foreground">
                          <span className="inline-flex items-center gap-1.5">
                            {isExpanded ? (
                              <ChevronDown size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                            ) : (
                              <ChevronRight size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                            )}
                            {process.pid}
                          </span>
                        </td>
                        <td className="max-w-[420px] px-3 py-2.5">
                          <p className="truncate font-mono text-xs text-foreground" title={process.command}>
                            {process.command}
                          </p>
                        </td>
                        <td className="truncate px-3 py-2.5 font-mono text-xs text-muted-foreground">
                          {process.user}
                        </td>
                        <td
                          className={cn(
                            "px-3 py-2.5 text-right font-mono text-xs font-medium tabular-nums",
                            toneClass(process.cpuPercent),
                          )}
                        >
                          {process.cpuPercent.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          <div className="flex items-baseline justify-end gap-2">
                            <span
                              className={cn(
                                "font-mono text-xs font-medium tabular-nums",
                                toneClass(process.memoryPercent),
                              )}
                            >
                              {process.memoryPercent.toFixed(1)}%
                            </span>
                            <span className="text-[11px] text-muted-foreground">
                              {formatBytes(process.rssBytes)}
                            </span>
                          </div>
                        </td>
                        <td
                          className="px-5 py-2.5 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {process.killable ? (
                            <Button
                              variant="danger"
                              size="sm"
                              loading={killingPid === process.pid}
                              disabled={killingPid !== null && killingPid !== process.pid}
                              onClick={() => onKill(process)}
                              aria-label={`Kill ${process.command} (PID ${process.pid})`}
                            >
                              Kill
                            </Button>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">Protected</span>
                          )}
                        </td>
                      </tr>
                      {isExpanded ? (
                        <tr className="border-b border-border/60 bg-muted/20">
                          <td colSpan={6} className="px-5 py-3">
                            <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                              <div className="sm:col-span-2 lg:col-span-4">
                                <span className="text-muted-foreground">Full command</span>
                                <p className="mt-1 break-all rounded-md border border-border bg-background/60 px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                                  {process.command}
                                </p>
                              </div>
                              <div>
                                <span className="text-muted-foreground">Process ID</span>
                                <p className="mt-0.5 font-mono tabular-nums text-foreground">{process.pid}</p>
                              </div>
                              <div>
                                <span className="text-muted-foreground">Owner</span>
                                <p className="mt-0.5 font-mono text-foreground">{process.user}</p>
                              </div>
                              <div>
                                <span className="text-muted-foreground">Resident memory (RSS)</span>
                                <p className="mt-0.5 font-mono tabular-nums text-foreground">
                                  {formatBytes(process.rssBytes)} ({process.memoryPercent.toFixed(2)}%)
                                </p>
                              </div>
                              <div>
                                <span className="text-muted-foreground">Signal policy</span>
                                <div className="mt-0.5 flex items-center gap-2">
                                  <Badge variant={process.killable ? "neutral" : "amber"}>
                                    {process.killable ? "Killable (SIGTERM → SIGKILL)" : "Protected system process"}
                                  </Badge>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      ) : null}

      {data && loading ? (
        <div className="border-t border-border px-5 py-2 text-xs text-muted-foreground">Refreshing…</div>
      ) : null}
    </Card>
  );
}
