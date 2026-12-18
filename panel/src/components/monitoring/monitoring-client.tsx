"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentService,
  KillProcessResponse,
  MonitoringDiagnosis,
  MonitoringSnapshot,
  MonitoringTimeRange,
  ProcessInfo,
  ProcessListResponse,
  RebootResponse,
  ServiceListResponse,
  SystemInfo,
} from "@/lib/types";
import { apiFetch, apiPost } from "@/components/api";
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
  const [activeTab, setActiveTab] = useState<MonitoringTab>("overview");
  const [timeRange, setTimeRange] = useState<MonitoringTimeRange>("1h");
  const [pollSeconds, setPollSeconds] = useState<PollIntervalSeconds>(5);
  const [paused, setPaused] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  const [snapshot, setSnapshot] = useState<MonitoringSnapshot | null>(null);
  const [snapshotState, setSnapshotState] = useState<LoadState>("loading");

  const [services, setServices] = useState<AgentService[] | null>(null);
  const [servicesFailed, setServicesFailed] = useState(false);
  const [actionService, setActionService] = useState<{
    name: string;
    action: "restart" | "stop" | "start" | "repair";
  } | null>(null);

  const [processes, setProcesses] = useState<ProcessListResponse | null>(null);
  const [processLoading, setProcessLoading] = useState(true);
  const [processFailed, setProcessFailed] = useState(false);
  const [processSort, setProcessSort] = useState<ProcessSort>("cpu");
  const [killing, setKilling] = useState<number | null>(null);

  const [rebooting, setRebooting] = useState(false);
  const [waitingBack, setWaitingBack] = useState(false);

  const [diagnosis, setDiagnosis] = useState<MonitoringDiagnosis | null>(null);
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagPanelOpen, setDiagPanelOpen] = useState(true);

  const snapshotRequest = useRef(0);
  const processRequest = useRef(0);
  const pollInFlight = useRef(false);

  const loadSnapshotAndServices = useCallback(async (range: MonitoringTimeRange) => {
    const requestId = ++snapshotRequest.current;
    const [snapResult, servicesResult] = await Promise.allSettled([
      apiFetch<MonitoringSnapshot>(`/api/monitoring/snapshot?range=${encodeURIComponent(range)}`),
      apiFetch<ServiceListResponse>("/api/services"),
    ]);

    if (requestId !== snapshotRequest.current) return;

    if (snapResult.status === "fulfilled") {
      setSnapshot(snapResult.value);
      setSnapshotState("ready");
      toast.dismiss("monitoring-snapshot-error");
    } else {
      const msg =
        snapResult.reason instanceof Error
          ? snapResult.reason.message
          : "Cannot reach the CloudDeck agent";
      toast.error(msg, {
        id: "monitoring-snapshot-error",
        action: { label: "Retry", onClick: () => void loadSnapshotAndServices(range) },
      });
      setSnapshotState("error");
    }

    setServicesFailed(servicesResult.status === "rejected");
    if (servicesResult.status === "fulfilled") {
      setServices(servicesResult.value.services);
      toast.dismiss("monitoring-services-error");
    } else {
      const msg =
        servicesResult.reason instanceof Error ? servicesResult.reason.message : "Failed to load services";
      toast.error(msg, {
        id: "monitoring-services-error",
        action: { label: "Retry", onClick: () => void loadSnapshotAndServices(range) },
      });
    }
  }, []);

  const loadProcesses = useCallback(async (sort: ProcessSort, options?: { silent?: boolean }) => {
    const requestId = ++processRequest.current;
    if (!options?.silent) {
      setProcessLoading(true);
    }

    const apiSort = sort === "pid" ? "cpu" : sort;
    try {
      const result = await apiFetch<ProcessListResponse>(`/api/processes?sort=${apiSort}`);
      if (requestId !== processRequest.current) return;
      setProcessFailed(false);
      setProcesses(result);
      toast.dismiss("monitoring-processes-error");
    } catch (error) {
      if (requestId !== processRequest.current) return;
      setProcessFailed(true);
      toast.error(error instanceof Error ? error.message : "Failed to load processes", {
        id: "monitoring-processes-error",
        action: { label: "Retry", onClick: () => void loadProcesses(sort) },
      });
      if (!options?.silent) {
        setProcesses(null);
      }
    } finally {
      if (requestId === processRequest.current) {
        setProcessLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSnapshotAndServices(timeRange);
  }, [loadSnapshotAndServices, timeRange]);

  useEffect(() => {
    void loadProcesses(processSort);
  }, [loadProcesses, processSort]);

  const refresh = useCallback(async () => {
    if (pollInFlight.current || actionService) return;
    pollInFlight.current = true;
    setRefreshing(true);
    try {
      await Promise.allSettled([
        loadSnapshotAndServices(timeRange),
        loadProcesses(processSort, { silent: true }),
      ]);
      setRefreshTick((t) => t + 1);
    } finally {
      pollInFlight.current = false;
      setRefreshing(false);
    }
  }, [actionService, loadSnapshotAndServices, loadProcesses, processSort, timeRange]);

  useEffect(() => {
    if (paused || actionService) return;
    const timer = setInterval(() => {
      void refresh();
    }, pollSeconds * 1000);
    return () => clearInterval(timer);
  }, [paused, actionService, pollSeconds, refresh]);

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
      await loadSnapshotAndServices(timeRange);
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
      await loadSnapshotAndServices(timeRange);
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
      await loadSnapshotAndServices(timeRange);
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
      await loadSnapshotAndServices(timeRange);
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
                  paused || actionService || failed.length
                    ? "bg-amber-500"
                    : snapshotState === "loading"
                      ? "bg-muted-foreground"
                      : "bg-emerald-500",
                )}
              />
              {paused || actionService
                ? "Paused"
                : failed.length
                  ? "Partial"
                  : snapshotState === "loading"
                    ? "Connecting…"
                    : `Live · ${pollSeconds}s`}
            </span>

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
                if (!next) void refresh();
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
              onClick={() => void refresh()}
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
        <TabsOverview
          snapshot={snapshot}
          loading={snapshotState === "loading"}
          diagnosis={diagnosis}
          diagnosing={diagnosing}
          onDiagnose={() => void onDiagnose()}
        />
      ) : null}

      {activeTab === "resources" ? (
        <TabsResources snapshot={snapshot} loading={snapshotState === "loading"} />
      ) : null}

      {activeTab === "network" ? (
        <TabsNetwork snapshot={snapshot} loading={snapshotState === "loading"} />
      ) : null}

      {activeTab === "websites" ? <TabsWebsites refreshTick={refreshTick} /> : null}

      {activeTab === "processes" ? (
        <ProcessesCard
          data={processes}
          loading={processLoading}
          sort={processSort}
          onSortChange={setProcessSort}
          killingPid={killing}
          onKill={(proc) => void onKill(proc)}
        />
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
