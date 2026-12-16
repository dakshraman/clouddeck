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
import { StatCard } from "@/components/stat-card";
import { ProcessesCard, type ProcessSort } from "@/components/monitoring/processes-card";
import { ServiceCard } from "@/components/monitoring/service-card";
import { formatBytes, percentOf, usageTone } from "@/components/format";
import { Activity, Cpu, HardDrive, MemoryStick, Power, Server } from "lucide-react";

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
  const [system, setSystem] = useState<SystemInfo | null>(null);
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

  const load = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) {
      setState("loading");
    }

    const [systemResult, servicesResult] = await Promise.allSettled([
      apiFetch<SystemInfo>("/api/system"),
      apiFetch<ServiceListResponse>("/api/services"),
    ]);

    if (systemResult.status === "fulfilled") {
      setSystem(systemResult.value);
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
      if (!options?.silent) {
        setSystem(null);
        setState("error");
      }
    }

    if (servicesResult.status === "fulfilled") {
      setServices(servicesResult.value.services);
      toast.dismiss("monitoring-services-error");
    } else {
      const msg =
        servicesResult.reason instanceof Error
          ? servicesResult.reason.message
          : "Failed to load services";
      toast.error(msg, {
        id: "monitoring-services-error",
        action: { label: "Retry", onClick: () => void load() },
      });
    }
  }, []);

  const loadProcesses = useCallback(
    async (sort: ProcessSort, options?: { silent?: boolean }) => {
      const requestId = ++processRequest.current;
      if (!options?.silent) {
        setProcessLoading(true);
      }

      try {
        const result = await apiFetch<ProcessListResponse>(`/api/processes?sort=${sort}`);
        if (requestId !== processRequest.current) return;
        setProcesses(result);
        toast.dismiss("monitoring-processes-error");
      } catch (error) {
        if (requestId !== processRequest.current) return;
        toast.error(
          error instanceof Error ? error.message : "Failed to load processes",
          {
            id: "monitoring-processes-error",
            action: { label: "Retry", onClick: () => void loadProcesses(sort) },
          },
        );
        if (!options?.silent) {
          setProcesses(null);
        }
      } finally {
        if (requestId === processRequest.current) {
          setProcessLoading(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    void loadProcesses(processSort);
  }, [loadProcesses, processSort]);

  useEffect(() => {
    // Pause polling while a service action runs so a stale probe cannot overwrite the
    // freshly probed state; skip ticks that would overlap the previous poll.
    if (actionService !== null) return;
    const timer = setInterval(() => {
      if (pollInFlight.current) return;
      pollInFlight.current = true;
      void Promise.allSettled([
        load({ silent: true }),
        loadProcesses(processSort, { silent: true }),
      ]).finally(() => {
        pollInFlight.current = false;
      });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [load, loadProcesses, processSort, actionService]);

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
      await load({ silent: true });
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
      await load({ silent: true });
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
      await load({ silent: true });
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
      await load({ silent: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Auto-fix failed");
    } finally {
      setActionService(null);
    }
  }

  async function onKill(process: ProcessInfo) {
    const command =
      process.command.length > 60 ? `${process.command.slice(0, 60)}…` : process.command;
    if (
      !window.confirm(
        `Kill PID ${process.pid} (${command})? It gets SIGTERM, then SIGKILL after 2 seconds.`,
      )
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
          void load({ silent: true });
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
        description="Host metrics, top processes, and web-stack services, refreshed every 5 seconds."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={healthChecking}
              onClick={() => void onRunHealthCheck()}
            >
              <Activity size={13} aria-hidden="true" />
              {healthChecking ? "Checking…" : "Run Health Check Now"}
            </Button>
            {system && !system.dryRun ? (
              <Button variant="outline" size="sm" disabled={rebooting || waitingBack} onClick={() => void onRebootServer()}>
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
                  {healthCheck.healthy ? "Healthy" : `${healthCheck.findings.length} issue${healthCheck.findings.length === 1 ? "" : "s"}`}
                </Badge>
              </div>
              <CardDescription className="mt-1">
                Disk {healthCheck.diskPercent.toFixed(1)}% · Memory {healthCheck.memoryPercent.toFixed(1)}% · Swap {healthCheck.swapPercent.toFixed(1)}% · Checked {new Date(healthCheck.checkedAt).toLocaleTimeString()}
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

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {state === "loading" ? (
          <>
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
            <Skeleton className="h-32" />
          </>
        ) : null}

        {state === "ready" && system ? (
          <>
            <StatCard
              label="CPU"
              value={`${Math.round(system.cpu.usagePercent)}%`}
              sub={`${system.cpu.cores} ${system.cpu.cores === 1 ? "core" : "cores"}`}
              icon={Cpu}
              progress={system.cpu.usagePercent}
              tone={usageTone(system.cpu.usagePercent)}
            />
            <StatCard
              label="Memory"
              value={formatBytes(system.memory.usedBytes)}
              sub={`of ${formatBytes(system.memory.totalBytes)} · ${Math.round(memoryPercent)}% used`}
              icon={MemoryStick}
              progress={memoryPercent}
              tone={usageTone(memoryPercent)}
            />
            <StatCard
              label="Disk"
              value={formatBytes(system.disk.usedBytes)}
              sub={`of ${formatBytes(system.disk.totalBytes)} · ${system.disk.mount}`}
              icon={HardDrive}
              progress={diskPercent}
              tone={usageTone(diskPercent)}
            />
            <Card className="p-5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground">Host</p>
                <Server size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              </div>
              <p className="mt-3 truncate font-mono text-lg font-medium text-foreground">
                {system.hostname}
              </p>
              <p className="mt-1 truncate text-xs text-muted-foreground">
                {system.os}
                {system.agentVersion ? ` · v${system.agentVersion}` : ""}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {typeof system.uptimeSeconds === "number" ? (
                  <Badge variant="neutral">Up {formatUptime(system.uptimeSeconds)}</Badge>
                ) : null}
                {system.dryRun ? <Badge variant="amber">Dry run</Badge> : null}
              </div>
            </Card>
          </>
        ) : null}
      </div>

      <div className="mt-8">
        <ProcessesCard
          data={processes}
          loading={processLoading}
          sort={processSort}
          onSortChange={setProcessSort}
          killingPid={killing}
          onKill={onKill}
        />
      </div>

      <div className="mb-4 mt-8">
        <CardTitle>Services</CardTitle>
        <CardDescription>
          Web-stack services probed by the agent. Restarts are audited.
        </CardDescription>
      </div>

      {services === null ? (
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
          {services.map((service) => (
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
