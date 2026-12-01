"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import type { Site, SiteListResponse, SystemInfo, Task, TaskListResponse } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusLamp } from "@/components/ui/status-lamp";
import { Skeleton } from "@/components/ui/skeleton";
import { DashboardToolbox } from "@/components/dashboard-toolbox";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import {
  formatBytes,
  percentOf,
  relativeTime,
  taskStatusVariant,
  taskTypeLabel,
  titleCase,
  usageTone,
} from "@/components/format";
import { Activity, Cpu, HardDrive, MemoryStick, Plus, X } from "lucide-react";
import { cn } from "@/components/ui/cn";

type LoadState = "loading" | "ready" | "error";

const levelClass: Record<string, string> = {
  red: "bg-destructive",
  amber: "bg-warning",
  indigo: "bg-brand",
  green: "bg-success",
};

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <dt className="shrink-0 text-xs text-muted-foreground">{label}</dt>
      <dd className="tabular min-w-0 truncate text-right text-[13px] text-card-foreground">{children}</dd>
    </div>
  );
}

function Meter({
  label,
  used,
  total,
  icon: Icon,
  unit = "bytes",
}: {
  label: string;
  used: number;
  total: number;
  icon: typeof Cpu;
  unit?: "bytes" | "percent";
}) {
  const percent = percentOf(used, total);
  const tone = usageTone(percent);
  const shown = Math.min(100, Math.max(0, percent));

  return (
    <div className="px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          <Icon size={16} className="text-muted-foreground/70" aria-hidden="true" />
          {label}
        </span>
        <span className="tabular text-xs text-muted-foreground">
          {unit === "percent" ? "of 100%" : `of ${formatBytes(total)}`}
        </span>
      </div>

      <div className="mt-2 flex items-baseline gap-1">
        <span className="tabular text-3xl font-medium leading-none text-foreground">
          {Math.round(percent)}
        </span>
        <span className="text-sm text-muted-foreground">%</span>
      </div>

      <div className="relative mt-3 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full transition-[width] duration-300", levelClass[tone])}
          style={{ width: `${shown}%` }}
        />
        {[25, 50, 75].map((tick) => (
          <span
            key={tick}
            className="absolute top-0 h-full w-px bg-card/90"
            style={{ left: `${tick}%` }}
            aria-hidden="true"
          />
        ))}
      </div>

      <p className="tabular mt-2 text-xs text-muted-foreground">
        {unit === "percent"
          ? `${Math.round(percent)}% in use`
          : `${formatBytes(used)} of ${formatBytes(total)}`}
      </p>
    </div>
  );
}

function HostHealth({
  system,
  loading,
}: {
  system: SystemInfo | null;
  loading: boolean;
}) {
  return (
    <Card className="mb-6 overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-medium text-card-foreground">Host health</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Live readings from this server.
          </p>
        </div>
        {system ? (
          <div className="flex items-center gap-4">
            <StatusLamp
              tone={system.dryRun ? "warn" : "ok"}
              label={system.dryRun ? "Dry run" : "Agent live"}
            />
            <span className="font-mono text-xs text-muted-foreground">
              {system.hostname} · v{system.agentVersion ?? "unknown"}
            </span>
          </div>
        ) : null}
      </div>

      {loading ? (
        <div className="grid gap-4 px-5 py-6 sm:grid-cols-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : system ? (
        <div className="grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <Meter
            label="CPU"
            used={system.cpu.usagePercent}
            total={100}
            icon={Cpu}
            unit="percent"
          />
          <Meter
            label="Memory"
            used={system.memory.usedBytes}
            total={system.memory.totalBytes}
            icon={MemoryStick}
          />
          <Meter
            label="Disk"
            used={system.disk.usedBytes}
            total={system.disk.totalBytes}
            icon={HardDrive}
          />
        </div>
      ) : (
        <p className="px-5 py-6 text-xs text-muted-foreground">No metrics available.</p>
      )}
    </Card>
  );
}

export default function DashboardPage() {
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [sites, setSites] = useState<Site[] | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [tasksError, setTasksError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setState("loading");
    setErrorMessage(null);
    setTasksError(null);

    const [systemResult, tasksResult, sitesResult] = await Promise.allSettled([
      apiFetch<SystemInfo>("/api/system"),
      apiFetch<TaskListResponse>("/api/tasks"),
      apiFetch<SiteListResponse>("/api/sites"),
    ]);

    if (systemResult.status === "fulfilled") {
      setSystem(systemResult.value);
      setState("ready");
    } else {
      setSystem(null);
      setState("error");
      setErrorMessage(
        systemResult.reason instanceof Error
          ? systemResult.reason.message
          : "Cannot reach the CloudDeck agent",
      );
    }

    if (tasksResult.status === "fulfilled") {
      setTasks(tasksResult.value.tasks);
    } else {
      setTasks(null);
      setTasksError(
        tasksResult.reason instanceof Error ? tasksResult.reason.message : "Failed to load tasks",
      );
    }

    if (sitesResult.status === "fulfilled") {
      setSites(sitesResult.value.sites);
    } else {
      setSites(null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const [taskFilter, setTaskFilter] = useState<"all" | "failed" | "succeeded">("all");
  const [showAllTasks, setShowAllTasks] = useState(false);
  const [dismissedFailedTaskIds, setDismissedFailedTaskIds] = useState<string[]>([]);

  useEffect(() => {
    try {
      const stored = localStorage.getItem("clouddeck_dismissed_failed_tasks");
      if (stored) {
        setDismissedFailedTaskIds(JSON.parse(stored));
      }
    } catch {}
  }, []);

  const dismissFailedTasks = () => {
    if (!tasks) return;
    const failedIds = tasks.filter((t) => t.status === "failed").map((t) => t.id);
    const updated = Array.from(new Set([...dismissedFailedTaskIds, ...failedIds]));
    setDismissedFailedTaskIds(updated);
    try {
      localStorage.setItem("clouddeck_dismissed_failed_tasks", JSON.stringify(updated));
    } catch {}
  };

  const loading = state === "loading";
  const failedTasks = tasks?.filter((task) => task.status === "failed") ?? [];
  const succeededTasks = tasks?.filter((task) => task.status === "succeeded") ?? [];
  const unacknowledgedFailedTasks =
    tasks?.filter((task) => task.status === "failed" && !dismissedFailedTaskIds.includes(task.id)) ?? [];
  const expiringCertificates =
    sites?.filter((site) => {
      if (!site.ssl.enabled || !site.ssl.expiresAt) return false;
      const expiry = Date.parse(site.ssl.expiresAt);
      return Number.isFinite(expiry) && expiry - Date.now() <= 30 * 24 * 60 * 60 * 1000;
    }) ?? [];

  const filteredTasks = (tasks ?? []).filter((task) => {
    if (taskFilter === "failed") return task.status === "failed";
    if (taskFilter === "succeeded") return task.status === "succeeded";
    return true;
  });

  const visibleTasks = showAllTasks ? filteredTasks : filteredTasks.slice(0, 8);

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Sites, data and host health on this server."
        actions={
          <Link href="/sites/new" className={buttonClass("primary", "md")}>
            <Plus size={16} aria-hidden="true" />
            New site
          </Link>
        }
      />

      {state === "error" ? (
        <Alert variant="error" className="mb-6">
          {errorMessage ?? "Cannot reach the CloudDeck agent"}
        </Alert>
      ) : null}
      {unacknowledgedFailedTasks.length > 0 ? (
        <Alert variant="warning" className="mb-6 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <span>
            {unacknowledgedFailedTasks.length === 1
              ? "The latest agent operation failed. Review recent tasks for details."
              : `${unacknowledgedFailedTasks.length} recent agent operations failed. Review recent tasks for details.`}
          </span>
          <span className="flex shrink-0 items-center gap-3">
            <button
              type="button"
              onClick={() => {
                setTaskFilter("failed");
                document.getElementById("recent-tasks")?.scrollIntoView({ behavior: "smooth" });
              }}
              className="text-xs font-medium text-foreground underline underline-offset-2 hover:text-brand"
            >
              View failed tasks ({unacknowledgedFailedTasks.length})
            </button>
            <button
              type="button"
              onClick={dismissFailedTasks}
              className="flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium text-muted-foreground hover:bg-secondary/50 hover:text-foreground"
              title="Dismiss warning"
            >
              <X size={14} aria-hidden="true" />
              Dismiss
            </button>
          </span>
        </Alert>
      ) : null}
      {expiringCertificates.length > 0 ? (
        <Alert variant="warning" className="mb-6">
          {expiringCertificates.length === 1
            ? `SSL certificate for ${expiringCertificates[0].domain} expires within 30 days.`
            : `${expiringCertificates.length} SSL certificates expire within 30 days.`}{" "}
          Review the affected site before renewal.
        </Alert>
      ) : null}

      <HostHealth system={system} loading={loading} />

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          <DashboardToolbox />

          <Card id="recent-tasks">
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Recent tasks</CardTitle>
                <CardDescription>Latest operations handled by the agent.</CardDescription>
              </div>
              <div className="flex items-center gap-1 self-start sm:self-auto">
                <button
                  type="button"
                  onClick={() => setTaskFilter("all")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    taskFilter === "all"
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                  )}
                >
                  All <span className="tabular">{tasks?.length ?? 0}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTaskFilter("failed")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    taskFilter === "failed"
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                  )}
                >
                  Failed <span className="tabular">{failedTasks.length}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTaskFilter("succeeded")}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    taskFilter === "succeeded"
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary/50 hover:text-foreground",
                  )}
                >
                  Succeeded <span className="tabular">{succeededTasks.length}</span>
                </button>
              </div>
            </CardHeader>

            {tasks === null && !tasksError ? (
              <CardBody className="grid gap-3">
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
                <Skeleton className="h-10" />
              </CardBody>
            ) : null}

            {tasksError ? (
              <CardBody>
                <Alert variant="error">{tasksError}</Alert>
              </CardBody>
            ) : null}

            {tasks && tasks.length === 0 ? (
              <CardBody>
                <EmptyState
                  icon={Activity}
                  title="No tasks yet"
                  description="Site and SSL operations will appear here as the agent runs them."
                />
              </CardBody>
            ) : null}

            {tasks && taskFilter === "failed" && failedTasks.length === 0 ? (
              <CardBody className="py-8 text-center text-xs text-muted-foreground">
                No failed operations recorded. All tasks completed successfully.
              </CardBody>
            ) : null}

            {tasks && visibleTasks.length > 0 ? (
              <>
                <ul className="divide-y divide-border px-5 pb-2 pt-1">
                  {visibleTasks.map((task) => {
                    const lastLog = task.logs.length > 0 ? task.logs[task.logs.length - 1].message : null;
                    const failureLine = task.status === "failed" ? task.error ?? lastLog : null;
                    return (
                      <li key={task.id} className="flex items-start justify-between gap-4 py-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13px] text-card-foreground">{taskTypeLabel(task.type)}</span>
                            {task.site ? (
                              <span className="truncate font-mono text-xs text-muted-foreground">
                                {task.site}
                              </span>
                            ) : null}
                          </div>
                          {failureLine ? (
                            <p className="mt-1 truncate font-mono text-xs text-destructive" title={failureLine}>
                              {failureLine}
                            </p>
                          ) : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-3">
                          <span className="tabular text-xs text-muted-foreground">{relativeTime(task.createdAt)}</span>
                          <Badge variant={taskStatusVariant(task.status)}>{titleCase(task.status)}</Badge>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {filteredTasks.length > 8 ? (
                  <div className="border-t border-border px-5 py-2.5 text-center">
                    <button
                      type="button"
                      onClick={() => setShowAllTasks(!showAllTasks)}
                      className="text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {showAllTasks ? "Show fewer tasks" : `Show all ${filteredTasks.length} tasks`}
                    </button>
                  </div>
                ) : null}
              </>
            ) : null}
          </Card>
        </div>

        <aside className="space-y-4 xl:sticky xl:top-20">
          <Card>
            <CardHeader>
              <CardTitle>Server information</CardTitle>
              {system ? (
                <StatusLamp
                  tone={system.dryRun ? "warn" : "ok"}
                  label={system.dryRun ? "Dry run" : "Live"}
                />
              ) : null}
            </CardHeader>
            <div className="px-5 pb-4">
              {loading ? (
                <div className="grid gap-2.5 py-2">
                  <Skeleton className="h-5" />
                  <Skeleton className="h-5" />
                  <Skeleton className="h-5" />
                  <Skeleton className="h-5" />
                </div>
              ) : system ? (
                <dl className="divide-y divide-border/70">
                  <InfoRow label="Hostname">
                    <span className="font-mono text-xs">{system.hostname}</span>
                  </InfoRow>
                  <InfoRow label="Operating system">{system.os}</InfoRow>
                  <InfoRow label="Agent version">
                    {system.agentVersion ? `v${system.agentVersion}` : "unknown"}
                  </InfoRow>
                  <InfoRow label="CPU cores">{system.cpu.cores}</InfoRow>
                  <InfoRow label="Disk mount">
                    <span className="font-mono text-xs">{system.disk.mount}</span>
                  </InfoRow>
                </dl>
              ) : (
                <p className="py-2 text-xs text-muted-foreground">
                  Agent unreachable. Server details are unavailable.
                </p>
              )}
            </div>
          </Card>
        </aside>
      </div>
    </>
  );
}
