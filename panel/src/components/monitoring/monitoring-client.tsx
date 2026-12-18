"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentService,
  KillProcessResponse,
  MonitoringDiagnosis,
  MonitoringMetricPoint,
  MonitoringSnapshot,
  MonitoringTimeRange,
  ProcessInfo,
  ProcessListResponse,
  RebootResponse,
  ServiceListResponse,
  SystemInfo,
} from "@/lib/types";
import { apiFetch, apiPost, isAbortError, onClearClientCaches } from "@/components/api";
import {
  DataState,
  OfflineNotice,
  StaleBadge,
  useOnlineStatus,
} from "@/components/data-state";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toaster";
import { PageHeader } from "@/components/page-header";
import { ProcessesCard, type ProcessSort } from "@/components/monitoring/processes-card";
import { TabsOverview } from "@/components/monitoring/tabs-overview";
import { TabsResources } from "@/components/monitoring/tabs-resources";
import { TabsNetwork } from "@/components/monitoring/tabs-network";
import { TabsWebsites } from "@/components/monitoring/tabs-websites";
import { TabsServices } from "@/components/monitoring/tabs-services";
import { TabsAlerts } from "@/components/monitoring/tabs-alerts";
import { percentOf, relativeTime } from "@/components/format";
import { cn } from "@/components/ui/cn";
import {
  Activity,
  Bell,
  ChevronDown,
  ChevronUp,
  Cpu,
  Globe,
  Layers,
  Network,
  Pause,
  Play,
  Power,
  RefreshCw,
  Server,
  Sparkles,
  X,
} from "lucide-react";

type MonitoringTab =
  | "overview"
  | "resources"
  | "network"
  | "websites"
  | "processes"
  | "services"
  | "alerts";

type PollIntervalSeconds = 5 | 15 | 30;
type LoadState = "loading" | "ready" | "error";

const TABS: { id: MonitoringTab; label: string; icon: typeof Activity }[] = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "resources", label: "Resources", icon: Cpu },
  { id: "network", label: "Network", icon: Network },
  { id: "websites", label: "Websites", icon: Globe },
  { id: "processes", label: "Processes", icon: Layers },
  { id: "services", label: "Services", icon: Server },
  { id: "alerts", label: "Alerts", icon: Bell },
];

const TIME_RANGES: MonitoringTimeRange[] = ["1h", "6h", "24h", "7d", "30d"];
const INTERVAL_OPTIONS: PollIntervalSeconds[] = [5, 15, 30];
const MAX_BACKOFF_MS = 120_000;

const RANGE_DURATION_MS: Record<MonitoringTimeRange, number> = {
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

interface MonitoringDeltaSnapshot extends MonitoringSnapshot {
  nextCursor?: string;
  resetRequired?: boolean;
  sampleIntervalSeconds?: number;
  isDelta?: boolean;
}

function deduplicateHistory(points: MonitoringMetricPoint[]): MonitoringMetricPoint[] {
  if (points.length <= 1) return points;
  const seen = new Set<string>();
  const out: MonitoringMetricPoint[] = [];
  for (const pt of points) {
    if (!seen.has(pt.timestamp)) {
      seen.add(pt.timestamp);
      out.push(pt);
    }
  }
  return out;
}

function mergeDeltaSnapshot(
  prev: MonitoringSnapshot | null,
  incoming: MonitoringDeltaSnapshot,
): MonitoringSnapshot {
  const incomingHistory = deduplicateHistory(incoming.history ?? []);
  if (!prev || !incoming.isDelta || incoming.resetRequired || prev.range !== incoming.range) {
    return {
      ...incoming,
      history: incomingHistory,
    };
  }

  const seen = new Set(prev.history.map((pt) => pt.timestamp));
  const additions = incomingHistory.filter((pt) => !seen.has(pt.timestamp));
  let merged = additions.length > 0 ? [...prev.history, ...additions] : prev.history;

  const collectedMs = Date.parse(incoming.collectedAt);
  if (Number.isFinite(collectedMs)) {
    const cutoffMs = collectedMs - RANGE_DURATION_MS[incoming.range];
    merged = merged.filter((pt) => {
      const ts = Date.parse(pt.timestamp);
      return !Number.isFinite(ts) || ts >= cutoffMs;
    });
  }

  return {
    ...incoming,
    history: merged,
  };
}

function computeBackoffMs(baseSeconds: number, failures: number): number {
  const baseMs = baseSeconds * 1000;
  if (failures <= 0) return baseMs;
  return Math.min(MAX_BACKOFF_MS, baseMs * 2 ** Math.min(failures, 5));
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function diagnosisVariant(severity: string): BadgeVariant {
  const s = severity.toLowerCase();
  if (s === "critical" || s === "high" || s === "error") return "red";
  if (s === "warning" || s === "warn" || s === "medium") return "amber";
  if (s === "healthy" || s === "ok" || s === "low") return "green";
  return "neutral";
}

export function MonitoringClient() {
  const online = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<MonitoringTab>("overview");
  const [timeRange, setTimeRange] = useState<MonitoringTimeRange>("1h");
  const [pollSeconds, setPollSeconds] = useState<PollIntervalSeconds>(5);
  const [paused, setPaused] = useState(false);
  const [isHidden, setIsHidden] = useState<boolean>(
    () => typeof document !== "undefined" && document.visibilityState === "hidden",
  );
  const [refreshing, setRefreshing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [pollCycle, setPollCycle] = useState(0);
  const [failureCount, setFailureCount] = useState(0);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<Date | null>(null);

  const [snapshot, setSnapshot] = useState<MonitoringSnapshot | null>(null);
  const [snapshotState, setSnapshotState] = useState<LoadState>("loading");
  const [snapshotError, setSnapshotError] = useState<unknown>(null);

  const [services, setServices] = useState<AgentService[] | null>(null);
  const [servicesFailed, setServicesFailed] = useState(false);
  const [actionService, setActionService] = useState<{
    name: string;
    action: "restart" | "stop" | "start" | "repair";
  } | null>(null);

  const [processes, setProcesses] = useState<ProcessListResponse | null>(null);
  const [processLoading, setProcessLoading] = useState(false);
  const [processFailed, setProcessFailed] = useState(false);
  const [processError, setProcessError] = useState<unknown>(null);
  const [processSort, setProcessSort] = useState<ProcessSort>("cpu");
  const [killing, setKilling] = useState<number | null>(null);

  const [rebooting, setRebooting] = useState(false);
  const [waitingBack, setWaitingBack] = useState(false);

  const [diagnosis, setDiagnosis] = useState<MonitoringDiagnosis | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagPanelOpen, setDiagPanelOpen] = useState(true);

  const snapshotRequest = useRef(0);
  const servicesRequest = useRef(0);
  const processRequest = useRef(0);
  const snapshotAbortRef = useRef<AbortController | null>(null);
  const servicesAbortRef = useRef<AbortController | null>(null);
  const processAbortRef = useRef<AbortController | null>(null);
  const cursorRef = useRef<{ range: MonitoringTimeRange; cursor: string } | null>(null);
  const pollInFlight = useRef(false);

  const loadSnapshot = useCallback(
    async (range: MonitoringTimeRange, options?: { resetCursor?: boolean }): Promise<boolean> => {
      snapshotAbortRef.current?.abort();
      const controller = new AbortController();
      snapshotAbortRef.current = controller;
      const requestId = ++snapshotRequest.current;

      if (options?.resetCursor || cursorRef.current?.range !== range) {
        cursorRef.current = null;
      }

      const cursorParam = cursorRef.current?.cursor ?? "init";
      const url = `/api/monitoring/snapshot?range=${encodeURIComponent(range)}&cursor=${encodeURIComponent(cursorParam)}`;

      try {
        const result = await apiFetch<MonitoringDeltaSnapshot>(url, { signal: controller.signal });
        if (controller.signal.aborted || requestId !== snapshotRequest.current) return true;

        if (result.nextCursor) {
          cursorRef.current = { range, cursor: result.nextCursor };
        }
        setSnapshot((prev) => mergeDeltaSnapshot(prev, result));
        setSnapshotState("ready");
        setSnapshotError(null);
        setLastUpdatedAt(new Date());
        toast.dismiss("monitoring-snapshot-error");
        return true;
      } catch (error) {
        if (isAbortError(error) || controller.signal.aborted || requestId !== snapshotRequest.current) {
          return true;
        }
        const msg = error instanceof Error ? error.message : "Cannot reach the CloudDeck agent";
        setSnapshotError(error);
        setSnapshotState("error");
        toast.error(msg, {
          id: "monitoring-snapshot-error",
          action: { label: "Retry", onClick: () => void loadSnapshot(range) },
        });
        return false;
      }
    },
    [],
  );

  const loadServices = useCallback(async (): Promise<boolean> => {
    servicesAbortRef.current?.abort();
    const controller = new AbortController();
    servicesAbortRef.current = controller;
    const requestId = ++servicesRequest.current;

    try {
      const result = await apiFetch<ServiceListResponse>("/api/services", {
        signal: controller.signal,
      });
      if (controller.signal.aborted || requestId !== servicesRequest.current) return true;
      setServicesFailed(false);
      setServices(result.services);
      setLastUpdatedAt(new Date());
      toast.dismiss("monitoring-services-error");
      return true;
    } catch (error) {
      if (isAbortError(error) || controller.signal.aborted || requestId !== servicesRequest.current) {
        return true;
      }
      setServicesFailed(true);
      const msg = error instanceof Error ? error.message : "Failed to load services";
      toast.error(msg, {
        id: "monitoring-services-error",
        action: { label: "Retry", onClick: () => void loadServices() },
      });
      return false;
    }
  }, []);

  const loadProcesses = useCallback(
    async (sort: ProcessSort, options?: { silent?: boolean }): Promise<boolean> => {
      processAbortRef.current?.abort();
      const controller = new AbortController();
      processAbortRef.current = controller;
      const requestId = ++processRequest.current;
      if (!options?.silent) {
        setProcessLoading(true);
      }

      const apiSort = sort === "pid" ? "cpu" : sort;
      try {
        const result = await apiFetch<ProcessListResponse>(`/api/processes?sort=${apiSort}`, {
          signal: controller.signal,
        });
        if (controller.signal.aborted || requestId !== processRequest.current) return true;
        setProcessFailed(false);
        setProcessError(null);
        setProcesses(result);
        setLastUpdatedAt(new Date());
        toast.dismiss("monitoring-processes-error");
        return true;
      } catch (error) {
        if (isAbortError(error) || controller.signal.aborted || requestId !== processRequest.current) {
          return true;
        }
        setProcessFailed(true);
        setProcessError(error);
        toast.error(error instanceof Error ? error.message : "Failed to load processes", {
          id: "monitoring-processes-error",
          action: { label: "Retry", onClick: () => void loadProcesses(sort) },
        });
        if (!options?.silent) {
          setProcesses(null);
        }
        return false;
      } finally {
        if (requestId === processRequest.current) {
          setProcessLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    setSnapshotState((prev) => (prev === "ready" ? "ready" : "loading"));
    void loadSnapshot(timeRange, { resetCursor: true });
    return () => {
      snapshotAbortRef.current?.abort();
    };
  }, [loadSnapshot, timeRange]);

  useEffect(() => {
    if (activeTab === "processes") {
      void loadProcesses(processSort);
    } else {
      processAbortRef.current?.abort();
    }
    if (activeTab === "services") {
      void loadServices();
    } else {
      servicesAbortRef.current?.abort();
    }
  }, [activeTab, loadProcesses, loadServices, processSort]);

  useEffect(() => {
    return () => {
      snapshotAbortRef.current?.abort();
      servicesAbortRef.current?.abort();
      processAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return onClearClientCaches(() => {
      snapshotAbortRef.current?.abort();
      servicesAbortRef.current?.abort();
      processAbortRef.current?.abort();
      cursorRef.current = null;
      setSnapshot(null);
      setSnapshotState("loading");
      setSnapshotError(null);
      setServices(null);
      setServicesFailed(false);
      setProcesses(null);
      setProcessFailed(false);
      setProcessError(null);
      setLastUpdatedAt(null);
      setFailureCount(0);
    });
  }, []);

  const refresh = useCallback(
    async (options?: { resetBackoff?: boolean }) => {
      if (pollInFlight.current || actionService) return;
      pollInFlight.current = true;
      setRefreshing(true);
      if (options?.resetBackoff) {
        setFailureCount(0);
      }

      try {
        const tasks: Promise<boolean>[] = [loadSnapshot(timeRange)];
        if (activeTab === "services") {
          tasks.push(loadServices());
        } else if (activeTab === "processes") {
          tasks.push(loadProcesses(processSort, { silent: true }));
        }

        const results = await Promise.all(tasks);
        const allOk = results.every(Boolean);
        setFailureCount((prev) => (allOk ? 0 : prev + 1));

        if (activeTab === "websites" || activeTab === "services") {
          setRefreshTick((t) => t + 1);
        }
      } finally {
        pollInFlight.current = false;
        setRefreshing(false);
        setPollCycle((c) => c + 1);
      }
    },
    [actionService, activeTab, loadProcesses, loadServices, loadSnapshot, processSort, timeRange],
  );

  // Pause routine polling when tab is hidden; resume with one immediate refresh when visible
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => {
      const hidden = document.visibilityState === "hidden";
      setIsHidden(hidden);
      if (!hidden && !paused && !actionService) {
        void refresh({ resetBackoff: true });
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [actionService, paused, refresh]);

  const backoffMs = computeBackoffMs(pollSeconds, failureCount);

  useEffect(() => {
    if (paused || actionService || isHidden || !online) return;
    const timer = setTimeout(() => {
      void refresh();
    }, backoffMs);
    return () => clearTimeout(timer);
  }, [actionService, backoffMs, isHidden, online, paused, pollCycle, refresh]);

  // Poll /api/system while a reboot is in progress until the host comes back online
  useEffect(() => {
    if (!waitingBack) return;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      void apiFetch<SystemInfo>("/api/system")
        .then(() => {
          setWaitingBack(false);
          toast.success("Server is back up.", { id: "monitoring-reboot" });
          void refresh();
        })
        .catch(() => {
          if (tries >= 90) {
            setWaitingBack(false);
            toast.error("The server hasn't come back after 15 minutes. Check it directly.", {
              id: "monitoring-reboot",
            });
          }
        });
    }, 10_000);
    return () => clearInterval(timer);
  }, [waitingBack, refresh]);

  async function onDiagnose() {
    setDiagnosing(true);
    setDiagPanelOpen(true);
    try {
      const result = await apiPost<MonitoringDiagnosis>("/api/monitoring/diagnose", {
        range: timeRange,
      });
      setDiagnosis(result);
      toast.success("AI diagnostics complete");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "AI diagnostics failed");
    } finally {
      setDiagnosing(false);
    }
  }

  async function onRestart(service: AgentService) {
    if (!window.confirm(`Restart ${service.label}? The service may be briefly unavailable.`)) {
      return;
    }
    setActionService({ name: service.name, action: "restart" });
    try {
      await apiFetch<AgentService>(`/api/services/${encodeURIComponent(service.name)}/restart`, {
        method: "POST",
      });
      toast.success(`${service.label} restarted`);
      await Promise.allSettled([loadSnapshot(timeRange), loadServices()]);
      setRefreshTick((t) => t + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Restart failed", {
        id: `service-action-${service.name}`,
        action: { label: "Auto-fix", onClick: () => void onRepair(service) },
      });
    } finally {
      setActionService(null);
    }
  }

  async function onStop(service: AgentService) {
    if (
      !window.confirm(
        `Stop ${service.label}? Sites and applications relying on this service will be offline until started again.`,
      )
    ) {
      return;
    }
    setActionService({ name: service.name, action: "stop" });
    try {
      await apiFetch<AgentService>(`/api/services/${encodeURIComponent(service.name)}/stop`, {
        method: "POST",
      });
      toast.success(`${service.label} stopped`);
      await Promise.allSettled([loadSnapshot(timeRange), loadServices()]);
      setRefreshTick((t) => t + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Stop failed");
    } finally {
      setActionService(null);
    }
  }

  async function onStart(service: AgentService) {
    setActionService({ name: service.name, action: "start" });
    try {
      await apiFetch<AgentService>(`/api/services/${encodeURIComponent(service.name)}/start`, {
        method: "POST",
      });
      toast.success(`${service.label} started`);
      await Promise.allSettled([loadSnapshot(timeRange), loadServices()]);
      setRefreshTick((t) => t + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Start failed", {
        id: `service-action-${service.name}`,
        action: { label: "Auto-fix", onClick: () => void onRepair(service) },
      });
    } finally {
      setActionService(null);
    }
  }

  async function onRepair(service: AgentService) {
    setActionService({ name: service.name, action: "repair" });
    try {
      await apiFetch<AgentService>(`/api/services/${encodeURIComponent(service.name)}/repair`, {
        method: "POST",
      });
      toast.success(`${service.label} repaired and started`);
      await Promise.allSettled([loadSnapshot(timeRange), loadServices()]);
      setRefreshTick((t) => t + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Auto-fix failed");
    } finally {
      setActionService(null);
    }
  }

  async function onKill(process: ProcessInfo) {
    const command = process.command.length > 60 ? `${process.command.slice(0, 60)}…` : process.command;
    if (
      !window.confirm(`Kill PID ${process.pid} (${command})? It gets SIGTERM, then SIGKILL after 2 seconds.`)
    ) {
      return;
    }

    setKilling(process.pid);
    try {
      await apiPost<KillProcessResponse>("/api/processes", { pid: process.pid });
      toast.success(`Killed PID ${process.pid}`);
      await loadProcesses(processSort, { silent: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to kill the process");
    } finally {
      setKilling(null);
    }
  }

  async function onRebootServer() {
    if (
      !window.confirm(
        "Reboot the server? Everything on it — including this panel — goes down until the machine is back.",
      )
    ) {
      return;
    }
    setRebooting(true);
    try {
      await apiFetch<RebootResponse>("/api/system/reboot", { method: "POST" });
      toast.info("Reboot initiated. Waiting for the server to come back…", {
        id: "monitoring-reboot",
      });
      setWaitingBack(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Reboot failed", {
        id: "monitoring-reboot",
      });
    } finally {
      setRebooting(false);
    }
  }

  const memoryPercent = snapshot
    ? percentOf(snapshot.memory.usedBytes, snapshot.memory.totalBytes)
    : 0;

  const failed = [
    snapshotState === "error" && "Telemetry",
    servicesFailed && "Services",
    processFailed && "Processes",
  ].filter(Boolean);

  const healthWarnings = [
    snapshot && snapshot.cpu.usagePercent >= 90 ? "CPU usage is above 90%." : null,
    snapshot && memoryPercent >= 90 ? "Memory usage is above 90%." : null,
    ...(services ?? [])
      .filter((service) => service.state === "stopped")
      .map((service) => `${service.label} is stopped.`),
  ].filter((warning): warning is string => warning !== null);
  const healthWarningText = healthWarnings.join(" ");

  useEffect(() => {
    if (healthWarningText) {
      toast.warning("Attention needed", {
        id: "monitoring-health-warnings",
        description: healthWarningText,
      });
    } else {
      toast.dismiss("monitoring-health-warnings");
    }
  }, [healthWarningText]);

  const stoppedCount = services?.filter((s) => s.state === "stopped").length ?? 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Monitoring"
        description={
          snapshot
            ? `${snapshot.hostname} · ${snapshot.os}${snapshot.kernel ? ` (${snapshot.kernel})` : ""} · Up ${formatUptime(snapshot.uptimeSeconds)}`
            : "Real-time host telemetry, per-site metrics, processes, services, and alerts."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={diagnosing}
              onClick={() => void onDiagnose()}
            >
              <Sparkles size={13} aria-hidden="true" />
              AI Diagnose
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={rebooting || waitingBack}
              onClick={() => void onRebootServer()}
            >
              <Power size={13} aria-hidden="true" />
              Reboot server
            </Button>
          </div>
        }
      />

      {/* Shared Console Toolbar: Tabs + Time Range + Live Refresh Controls */}
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <nav
            aria-label="Monitoring sections"
            className="flex flex-wrap items-center gap-1"
            role="tablist"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
                    isActive
                      ? "bg-secondary text-secondary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  <Icon size={13} aria-hidden="true" />
                  <span>{tab.label}</span>
                  {tab.id === "services" && stoppedCount > 0 ? (
                    <span className="ml-0.5 rounded-full bg-red-500/15 px-1.5 py-0.2 text-[10px] font-medium tabular-nums text-red-700 dark:text-red-400">
                      {stoppedCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
              <span
                className={cn(
                  "size-2 rounded-full",
                  !online || paused || actionService || isHidden || failed.length
                    ? "bg-amber-500"
                    : snapshotState === "loading"
                      ? "bg-muted-foreground"
                      : "bg-emerald-500",
                )}
              />
              {!online
                ? "Offline"
                : paused || actionService
                  ? "Paused"
                  : isHidden
                    ? "Background"
                    : failureCount > 0
                      ? `Backoff · ${Math.round(backoffMs / 1000)}s`
                      : failed.length
                        ? "Partial"
                        : snapshotState === "loading"
                          ? "Connecting…"
                          : `Live · ${pollSeconds}s`}
            </span>

            {lastUpdatedAt ? (
              <StaleBadge
                stale={failed.length > 0 || !online}
                lastUpdated={lastUpdatedAt}
                showFresh
              />
            ) : null}

            {/* Time-range selector */}
            <div
              className="inline-flex rounded-lg border border-border bg-background/50 p-0.5"
              role="group"
              aria-label="Time range"
            >
              {TIME_RANGES.map((range) => (
                <button
                  key={range}
                  type="button"
                  aria-pressed={timeRange === range}
                  onClick={() => setTimeRange(range)}
                  className={cn(
                    "rounded-md px-2 py-1 text-xs font-medium tabular-nums transition-colors",
                    timeRange === range
                      ? "bg-secondary text-secondary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {range}
                </button>
              ))}
            </div>

            {/* Interval selector */}
            <div
              className="inline-flex rounded-lg border border-border bg-background/50 p-0.5"
              role="group"
              aria-label="Refresh interval"
            >
              {INTERVAL_OPTIONS.map((sec) => (
                <button
                  key={sec}
                  type="button"
                  aria-pressed={pollSeconds === sec}
                  onClick={() => setPollSeconds(sec)}
                  className={cn(
                    "rounded-md px-2 py-1 text-xs font-medium tabular-nums transition-colors",
                    pollSeconds === sec
                      ? "bg-secondary text-secondary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {sec}s
                </button>
              ))}
            </div>

            <Button
              size="icon-sm"
              variant="outline"
              disabled={!!actionService}
              aria-label={paused ? "Resume updates" : "Pause updates"}
              title={paused ? "Resume updates" : "Pause updates"}
              onClick={() => {
                const next = !paused;
                setPaused(next);
                if (!next) void refresh({ resetBackoff: true });
              }}
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
            </Button>

            <Button
              size="icon-sm"
              variant="outline"
              disabled={refreshing || !!actionService}
              aria-label="Refresh now"
              title="Refresh now"
              onClick={() => void refresh({ resetBackoff: true })}
            >
              <RefreshCw size={14} className={refreshing ? "motion-safe:animate-spin" : ""} />
            </Button>
          </div>
        </div>

        {failed.length > 0 ? (
          <p role="status" className="border-t border-border bg-amber-500/10 px-4 py-2.5 text-xs text-foreground">
            Updates failed for {failed.join(", ")}. Previously loaded values may be stale.
          </p>
        ) : null}
      </Card>

      <OfflineNotice
        offline={!online}
        lastUpdated={lastUpdatedAt}
        onRetry={() => void refresh({ resetBackoff: true })}
        retrying={refreshing}
      />

      {/* Inline / Collapsible AI Diagnostics Panel */}
      {(diagnosis || diagnosing) ? (
        <Card>
          <CardHeader className="flex-wrap items-center gap-3 pb-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Sparkles size={15} className="text-brand" aria-hidden="true" />
                <CardTitle>AI diagnostics</CardTitle>
                {diagnosis ? (
                  <Badge variant={diagnosisVariant(diagnosis.severity)}>{diagnosis.severity}</Badge>
                ) : null}
              </div>
              <CardDescription>
                {diagnosing
                  ? "Inspecting host telemetry, historical spikes, and service health…"
                  : diagnosis
                    ? `Generated ${relativeTime(diagnosis.generatedAt)} · Window ${timeRange}`
                    : null}
              </CardDescription>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={diagPanelOpen ? "Collapse diagnostics" : "Expand diagnostics"}
                onClick={() => setDiagPanelOpen((open) => !open)}
              >
                {diagPanelOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </Button>
              {diagnosis ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Dismiss diagnostics"
                  onClick={() => setDiagnosis(null)}
                >
                  <X size={14} />
                </Button>
              ) : null}
            </div>
          </CardHeader>
          {diagPanelOpen && diagnosis ? (
            <CardBody className="space-y-4 border-t border-border pt-4">
              <p className="text-sm text-foreground">{diagnosis.summary}</p>
              {diagnosis.findings.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="text-xs font-medium text-muted-foreground">Findings</h3>
                  <ul className="space-y-2">
                    {diagnosis.findings.map((finding, idx) => (
                      <li
                        key={`${finding.title}-${idx}`}
                        className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-medium text-foreground">{finding.title}</p>
                          <p className="mt-0.5 text-muted-foreground">{finding.detail}</p>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                          {finding.metric}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {diagnosis.recommendations.length > 0 ? (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-medium text-muted-foreground">Recommended fixes</h3>
                  <ul className="list-disc space-y-1 pl-4 text-xs text-foreground">
                    {diagnosis.recommendations.map((rec, idx) => (
                      <li key={idx}>{rec}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </CardBody>
          ) : null}
        </Card>
      ) : null}

      {/* Active Tab Content */}
      {activeTab === "overview" ? (
        <DataState
          data={snapshot}
          loading={snapshotState === "loading"}
          error={snapshotError}
          lastUpdated={lastUpdatedAt}
          onRetry={() => void refresh({ resetBackoff: true })}
          retrying={refreshing}
          errorTitle="Telemetry unavailable"
          loadingFallback={
            <TabsOverview
              snapshot={null}
              loading
              diagnosis={diagnosis}
              diagnosing={diagnosing}
              onDiagnose={() => void onDiagnose()}
            />
          }
        >
          {(snap) => (
            <TabsOverview
              snapshot={snap}
              loading={false}
              diagnosis={diagnosis}
              diagnosing={diagnosing}
              onDiagnose={() => void onDiagnose()}
            />
          )}
        </DataState>
      ) : null}

      {activeTab === "resources" ? (
        <DataState
          data={snapshot}
          loading={snapshotState === "loading"}
          error={snapshotError}
          lastUpdated={lastUpdatedAt}
          onRetry={() => void refresh({ resetBackoff: true })}
          retrying={refreshing}
          errorTitle="Resource telemetry unavailable"
          loadingFallback={<TabsResources snapshot={null} loading />}
        >
          {(snap) => <TabsResources snapshot={snap} loading={false} />}
        </DataState>
      ) : null}

      {activeTab === "network" ? (
        <DataState
          data={snapshot}
          loading={snapshotState === "loading"}
          error={snapshotError}
          lastUpdated={lastUpdatedAt}
          onRetry={() => void refresh({ resetBackoff: true })}
          retrying={refreshing}
          errorTitle="Network telemetry unavailable"
          loadingFallback={<TabsNetwork snapshot={null} loading />}
        >
          {(snap) => <TabsNetwork snapshot={snap} loading={false} />}
        </DataState>
      ) : null}

      {activeTab === "websites" ? <TabsWebsites refreshTick={refreshTick} /> : null}

      {activeTab === "processes" ? (
        <DataState
          data={processes}
          loading={processLoading}
          error={processError}
          lastUpdated={lastUpdatedAt}
          onRetry={() => void loadProcesses(processSort)}
          retrying={processLoading}
          errorTitle="Process list unavailable"
          loadingFallback={
            <ProcessesCard
              data={null}
              loading
              sort={processSort}
              onSortChange={setProcessSort}
              killingPid={killing}
              onKill={(proc) => void onKill(proc)}
            />
          }
        >
          {(procData) => (
            <ProcessesCard
              data={procData}
              loading={false}
              sort={processSort}
              onSortChange={setProcessSort}
              killingPid={killing}
              onKill={(proc) => void onKill(proc)}
            />
          )}
        </DataState>
      ) : null}

      {activeTab === "services" ? (
        <TabsServices
          services={services}
          servicesFailed={servicesFailed}
          actionService={actionService}
          onRestart={(svc) => void onRestart(svc)}
          onStop={(svc) => void onStop(svc)}
          onStart={(svc) => void onStart(svc)}
          onRepair={(svc) => void onRepair(svc)}
          refreshTick={refreshTick}
        />
      ) : null}

      {activeTab === "alerts" ? <TabsAlerts /> : null}
    </div>
  );
}
