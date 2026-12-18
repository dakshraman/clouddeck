"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  AgentService,
  AlertCheckResponse,
  KillProcessResponse,
  ProcessInfo,
  ProcessListResponse,
  RebootResponse,
  ServiceListResponse,
  SystemInfo,
} from "@/lib/types";
import { apiFetch, apiPost } from "@/components/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { ResourceTrend } from "./resource-trend";
import { ProcessesCard, type ProcessSort } from "@/components/monitoring/processes-card";
import { ServiceCard } from "@/components/monitoring/service-card";
import { formatBytes, percentOf } from "@/components/format";
import { Activity, Cpu, HardDrive, MemoryStick, Power, Server, RefreshCw, Pause, Play } from "lucide-react";

const POLL_INTERVAL_MS = 5000;

type LoadState = "loading" | "ready" | "error";

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function MonitoringClient() {
  const [samples, setSamples] = useState<{ time: number; system: SystemInfo }[]>([]);
  const latest = samples.at(-1);
  const system = latest?.system;
  const [minutes, setMinutes] = useState(1);
  const history = samples.filter((s) => latest && latest.time - s.time <= minutes * 60000);
  const [paused, setPaused] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [servicesFailed, setServicesFailed] = useState(false);
  const [processFailed, setProcessFailed] = useState(false);
  const [stoppedOnly, setStoppedOnly] = useState(false);
  const systemRequest = useRef(0);
  const [services, setServices] = useState<AgentService[] | null>(null);
  const [state, setState] = useState<LoadState>("loading");
  const [processes, setProcesses] = useState<ProcessListResponse | null>(null);
  const [processLoading, setProcessLoading] = useState(true);
  const [processSort, setProcessSort] = useState<ProcessSort>("cpu");
  const [actionService, setActionService] = useState<{
    name: string;
    action: "restart" | "stop" | "start" | "repair";
  } | null>(null);
  const [killing, setKilling] = useState<number | null>(null);
  const [rebooting, setRebooting] = useState(false);
  const [waitingBack, setWaitingBack] = useState(false);
  const [healthCheck, setHealthCheck] = useState<AlertCheckResponse | null>(null);
  const [healthChecking, setHealthChecking] = useState(false);
  const pollInFlight = useRef(false);
  const processRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++systemRequest.current;

    const [systemResult, servicesResult] = await Promise.allSettled([
      apiFetch<SystemInfo>("/api/system"),
      apiFetch<ServiceListResponse>("/api/services"),
    ]);

    if (request !== systemRequest.current) return;
    if (systemResult.status === "fulfilled") {
      const time = Date.now();
      const system = systemResult.value;
      setSamples((prev) => [
        ...prev.filter(
          (s) => s.system.hostname === system.hostname && time - s.time <= 300000 && time > s.time,
        ),
        { time, system },
      ]);
      setState("ready");
      toast.dismiss("monitoring-system-error");
    } else {
      const msg =
        systemResult.reason instanceof Error
          ? systemResult.reason.message
          : "Cannot reach the CloudDeck agent";
      toast.error(msg, {
        id: "monitoring-system-error",
        action: { label: "Retry", onClick: () => void load() },
      });
      setState("error");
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
        action: { label: "Retry", onClick: () => void load() },
      });
    }
  }, []);

  const loadProcesses = useCallback(async (sort: ProcessSort, options?: { silent?: boolean }) => {
    const requestId = ++processRequest.current;
    if (!options?.silent) {
      setProcessLoading(true);
    }

    try {
      const result = await apiFetch<ProcessListResponse>(`/api/processes?sort=${sort}`);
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
    void load();
  }, [load]);

  useEffect(() => {
    void loadProcesses(processSort);
  }, [loadProcesses, processSort]);

  const refresh = useCallback(async () => {
    if (pollInFlight.current || actionService) return;
    pollInFlight.current = true;
    setRefreshing(true);
    try {
      await Promise.allSettled([load(), loadProcesses(processSort, { silent: true })]);
    } finally {
      pollInFlight.current = false;
      setRefreshing(false);
    }
  }, [actionService, load, loadProcesses, processSort]);

  useEffect(() => {
    if (paused || actionService) return;
    const timer = setInterval(refresh, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [paused, refresh, actionService]);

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
      await load();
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
      await load();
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
      await load();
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
      await load();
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

  // While a reboot is in flight the panel is down with the machine; poll
  // until it answers again (up to 15 minutes), then refresh the dashboard.
  useEffect(() => {
    if (!waitingBack) return;
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      void apiFetch<SystemInfo>("/api/system")
        .then(() => {
          setWaitingBack(false);
          toast.success("Server is back up.", { id: "monitoring-reboot" });
          void load();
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
  }, [waitingBack, load]);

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

  async function onRunHealthCheck() {
    setHealthChecking(true);
    try {
      const result = await apiPost<AlertCheckResponse>("/api/alerts/check", {});
      setHealthCheck(result);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Health check failed");
    } finally {
      setHealthChecking(false);
    }
  }

  const memoryPercent = system ? percentOf(system.memory.usedBytes, system.memory.totalBytes) : 0;
  const diskPercent = system ? percentOf(system.disk.usedBytes, system.disk.totalBytes) : 0;
  const stopped = services?.filter((service) => service.state === "stopped") ?? [];
  const failed = [
    state === "error" && "Host",
    servicesFailed && "Services",
    processFailed && "Processes",
  ].filter(Boolean);
  const healthWarnings = [
    system && system.cpu.usagePercent >= 90 ? "CPU usage is above 90%." : null,
    system && memoryPercent >= 90 ? "Memory usage is above 90%." : null,
    system && diskPercent >= 90 ? `Disk usage is above 90% on ${system.disk.mount}.` : null,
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

  return (
    <>
      <PageHeader
        title="Monitoring"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={healthChecking}
              onClick={() => void onRunHealthCheck()}
            >
              <Activity size={13} aria-hidden="true" />
              {healthChecking ? "Checking…" : "Health check"}
            </Button>
            {system && !system.dryRun ? (
              <Button
                variant="outline"
                size="sm"
                disabled={rebooting || waitingBack}
                onClick={() => void onRebootServer()}
              >
                <Power size={13} aria-hidden="true" />
                Reboot server
              </Button>
            ) : null}
          </div>
        }
      />

      {healthCheck ? (
        <Card className="mb-6 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <CardTitle>Proactive Health Check</CardTitle>
                <Badge variant={healthCheck.healthy ? "green" : "amber"}>
                  {healthCheck.healthy
                    ? "Healthy"
                    : `${healthCheck.findings.length} issue${healthCheck.findings.length === 1 ? "" : "s"}`}
                </Badge>
              </div>
              <CardDescription className="mt-1">
                Disk {healthCheck.diskPercent.toFixed(1)}% · Memory {healthCheck.memoryPercent.toFixed(1)}% ·
                Swap {healthCheck.swapPercent.toFixed(1)}% · Checked{" "}
                {new Date(healthCheck.checkedAt).toLocaleTimeString()}
              </CardDescription>
            </div>
            {healthCheck.alertsDispatched > 0 ? (
              <Badge variant="neutral">
                {healthCheck.alertsDispatched} alert{healthCheck.alertsDispatched === 1 ? "" : "s"} dispatched
              </Badge>
            ) : null}
          </div>

          {healthCheck.findings.length > 0 ? (
            <ul className="mt-4 space-y-2">
              {healthCheck.findings.map((finding) => (
                <li
                  key={finding.key}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant={finding.severity === "critical" ? "red" : "amber"}>
                      {finding.severity}
                    </Badge>
                    <span className="font-medium text-foreground">{finding.title}:</span>
                    <span className="text-muted-foreground">{finding.message}</span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    {finding.alertSent ? <Badge variant="neutral">Alert sent</Badge> : null}
                    {finding.cooldown ? <Badge variant="neutral">In cooldown</Badge> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              All disk, memory, swap, core service, and SSL certificate checks passed.
            </p>
          )}
        </Card>
      ) : null}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Server size={16} aria-hidden />
              <span className="truncate">{system?.hostname ?? "Host resources"}</span>
              {system?.dryRun && <Badge variant="amber">Dry run</Badge>}
            </div>
            {system && (
              <CardDescription className="break-words">
                {system.os}
                {system.agentVersion && ` · v${system.agentVersion}`}
                {typeof system.uptimeSeconds === "number" && ` · Up ${formatUptime(system.uptimeSeconds)}`}
              </CardDescription>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 flex items-center gap-2 text-xs text-muted-foreground">
              <span
                className={`size-2 rounded-full ${paused || actionService || failed.length ? "bg-amber-500" : state === "loading" ? "bg-muted-foreground" : "bg-emerald-500"}`}
              />
              {paused || actionService
                ? "Paused"
                : failed.length
                  ? "Partial data"
                  : state === "loading"
                    ? "Connecting…"
                    : "Live · 5s"}
            </span>
            <div
              className="flex rounded-lg border border-border p-0.5"
              role="group"
              aria-label="Chart window"
            >
              {[1, 5].map((n) => (
                <button
                  key={n}
                  aria-pressed={minutes === n}
                  onClick={() => setMinutes(n)}
                  className={`rounded-md px-2 py-1 text-xs font-medium ${minutes === n ? "bg-secondary text-secondary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {n}m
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
                setPaused(!paused);
                if (paused) void refresh();
              }}
            >
              {paused ? <Play size={14} /> : <Pause size={14} />}
            </Button>
            <Button
              size="icon-sm"
              variant="outline"
              disabled={refreshing || !!actionService || state === "loading"}
              aria-label="Refresh now"
              title="Refresh now"
              onClick={() => void refresh()}
            >
              <RefreshCw size={14} className={refreshing ? "motion-safe:animate-spin" : ""} />
            </Button>
          </div>
        </div>
        {failed.length > 0 && (
          <p role="status" className="border-t border-border bg-amber-500/10 px-5 py-3 text-sm">
            Updates failed for {failed.join(", ")}. Previously loaded values may be stale.
          </p>
        )}
        {state === "loading" && <Skeleton className="m-5 h-44" />}
        {system && (
          <div className="grid divide-y divide-border border-t border-border md:grid-cols-3 md:divide-x md:divide-y-0">
            <ResourceTrend
              label="CPU"
              icon={Cpu}
              color="text-blue-600 dark:text-blue-400"
              detail={`${system.cpu.cores} ${system.cpu.cores === 1 ? "core" : "cores"}`}
              samples={history.map(({ time, system }) => ({ time, value: system.cpu.usagePercent }))}
            />
            <ResourceTrend
              label="Memory"
              icon={MemoryStick}
              color="text-violet-600 dark:text-violet-400"
              detail={`${formatBytes(system.memory.usedBytes)} of ${formatBytes(system.memory.totalBytes)}`}
              samples={history.map(({ time, system: { memory } }) => ({
                time,
                value: percentOf(memory.usedBytes, memory.totalBytes),
              }))}
            />
            <ResourceTrend
              label="Disk"
              icon={HardDrive}
              color="text-teal-600 dark:text-teal-400"
              detail={`${formatBytes(system.disk.usedBytes)} of ${formatBytes(system.disk.totalBytes)} · ${system.disk.mount}`}
              samples={history.map(({ time, system: { disk } }) => ({
                time,
                value: percentOf(disk.usedBytes, disk.totalBytes),
              }))}
            />
          </div>
        )}
      </Card>

      <div className="mt-6">
        <ProcessesCard
          data={processes}
          loading={processLoading}
          sort={processSort}
          onSortChange={setProcessSort}
          killingPid={killing}
          onKill={onKill}
        />
      </div>

      <div className="mb-4 mt-8 flex flex-wrap items-center justify-between gap-3" id="services">
        <div>
          <CardTitle>Services</CardTitle>
          <CardDescription>Service restarts are audited.</CardDescription>
        </div>
        {!!services?.length && (
          <div className="flex gap-1">
            <Button
              size="sm"
              variant={stoppedOnly ? "ghost" : "secondary"}
              aria-pressed={!stoppedOnly}
              onClick={() => setStoppedOnly(false)}
            >
              All ({services.length})
            </Button>
            <Button
              size="sm"
              variant={stoppedOnly ? "secondary" : "ghost"}
              aria-pressed={stoppedOnly}
              onClick={() => setStoppedOnly(true)}
            >
              Stopped ({stopped.length})
            </Button>
          </div>
        )}
      </div>
      {stoppedOnly && !stopped.length && !!services?.length && (
        <p className="text-sm text-muted-foreground">No stopped services reported.</p>
      )}

      {services === null && !servicesFailed ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
          <Skeleton className="h-48" />
        </div>
      ) : null}

      {services && services.length === 0 ? (
        <EmptyState
          icon={Server}
          title="No services reported"
          description="The agent did not report any web-stack services."
        />
      ) : null}

      {services && services.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {(stoppedOnly ? stopped : services).map((service) => (
            <ServiceCard
              key={service.name}
              service={service}
              actionInFlight={actionService?.name === service.name ? actionService.action : null}
              disabled={actionService !== null}
              onRestart={() => void onRestart(service)}
              onStop={() => void onStop(service)}
              onStart={() => void onStart(service)}
              onRepair={() => void onRepair(service)}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}
