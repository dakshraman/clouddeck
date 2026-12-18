"use client";

import { useCallback, useEffect, useState } from "react";
import type { AgentService, ServiceHistoryEvent } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty-state";
import { ServiceCard } from "@/components/monitoring/service-card";
import { toast } from "@/components/ui/toaster";
import { relativeTime, shortDateTime, titleCase } from "@/components/format";
import { History, RefreshCw, Server } from "lucide-react";

interface TabsServicesProps {
  services: AgentService[] | null;
  servicesFailed: boolean;
  actionService: {
    name: string;
    action: "restart" | "stop" | "start" | "repair";
  } | null;
  onRestart: (service: AgentService) => void;
  onStop: (service: AgentService) => void;
  onStart: (service: AgentService) => void;
  onRepair: (service: AgentService) => void;
  refreshTick: number;
}

type HistoryApiResponse =
  | ServiceHistoryEvent[]
  | { events?: ServiceHistoryEvent[]; history?: ServiceHistoryEvent[] };

function eventBadgeVariant(event: string): BadgeVariant {
  const e = event.toLowerCase();
  if (e.includes("crash") || e.includes("down") || e.includes("fail") || e.includes("stop")) {
    return "red";
  }
  if (e.includes("restart") || e.includes("repair")) return "amber";
  if (e.includes("start") || e.includes("recover") || e.includes("up")) return "green";
  return "neutral";
}

function formatDowntime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "0s";
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const mins = Math.floor(seconds / 60);
  const rem = Math.round(seconds % 60);
  if (mins < 60) return rem > 0 ? `${mins}m ${rem}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

export function TabsServices({
  services,
  servicesFailed,
  actionService,
  onRestart,
  onStop,
  onStart,
  onRepair,
  refreshTick,
}: TabsServicesProps) {
  const [stoppedOnly, setStoppedOnly] = useState(false);
  const [history, setHistory] = useState<ServiceHistoryEvent[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(true);

  const loadHistory = useCallback(async (silent = false) => {
    if (!silent) setHistoryLoading(true);
    try {
      const res = await apiFetch<HistoryApiResponse>("/api/monitoring/services/history");
      const items = Array.isArray(res) ? res : (res.events ?? res.history ?? []);
      setHistory(items);
      toast.dismiss("monitoring-services-history-error");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load service history", {
        id: "monitoring-services-history-error",
      });
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHistory(history !== null);
  }, [loadHistory, refreshTick]);

  const stopped = services?.filter((service) => service.state === "stopped") ?? [];

  return (
    <div className="space-y-6">
      <div>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium text-foreground">Managed services</h2>
            <p className="text-xs text-muted-foreground">
              Start, stop, restart, or auto-repair core web-stack daemons. Restarts are audited.
            </p>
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

        {stoppedOnly && !stopped.length && !!services?.length ? (
          <p className="text-sm text-muted-foreground">No stopped services reported.</p>
        ) : null}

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
                onRestart={() => onRestart(service)}
                onStop={() => onStop(service)}
                onStart={() => onStart(service)}
                onRepair={() => onRepair(service)}
              />
            ))}
          </div>
        ) : null}
      </div>

      <Card className="overflow-hidden">
        <CardHeader className="flex-wrap items-center gap-3 pb-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <History size={15} className="text-muted-foreground" aria-hidden="true" />
              <CardTitle>Service history timeline</CardTitle>
            </div>
            <CardDescription>Recent crashes, restarts, stops, and recorded downtime.</CardDescription>
          </div>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={historyLoading}
            aria-label="Refresh service history"
            onClick={() => void loadHistory(false)}
          >
            <RefreshCw size={14} className={historyLoading ? "motion-safe:animate-spin" : ""} />
          </Button>
        </CardHeader>

        {historyLoading && !history ? (
          <div className="space-y-3 border-t border-border p-5">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : !history || history.length === 0 ? (
          <div className="border-t border-border px-5 py-8 text-center text-xs text-muted-foreground">
            No service state transitions or downtime events recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-border border-t border-border">
            {history.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-start justify-between gap-3 px-5 py-3 text-xs hover:bg-muted/20"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-medium text-foreground">{item.service}</span>
                    <Badge variant={eventBadgeVariant(item.event)}>{titleCase(item.event)}</Badge>
                    {item.downtimeSeconds > 0 ? (
                      <span className="font-mono tabular-nums text-muted-foreground">
                        Downtime {formatDowntime(item.downtimeSeconds)}
                      </span>
                    ) : null}
                  </div>
                  {item.detail ? <p className="text-muted-foreground">{item.detail}</p> : null}
                </div>
                <div className="shrink-0 text-right tabular-nums text-muted-foreground">
                  <p>{relativeTime(item.timestamp)}</p>
                  <p className="text-[11px] opacity-80">{shortDateTime(item.timestamp)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
