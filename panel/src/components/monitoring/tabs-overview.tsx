"use client";

import type { MonitoringDiagnosis, MonitoringSnapshot } from "@/lib/types";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { MetricChart } from "@/components/monitoring/metric-chart";
import { HealthScoreCard } from "@/components/monitoring/health-score-card";
import { formatBytes, percentOf, relativeTime } from "@/components/format";
import { cn } from "@/components/ui/cn";
import { Activity, Cpu, HardDrive, MemoryStick, Network, Sparkles } from "lucide-react";

interface TabsOverviewProps {
  snapshot: MonitoringSnapshot | null;
  loading: boolean;
  diagnosis: MonitoringDiagnosis | null;
  diagnosing: boolean;
  onDiagnose: () => void;
}

function severityVariant(severity: string): BadgeVariant {
  const s = severity.toLowerCase();
  if (s === "critical" || s === "high" || s === "error") return "red";
  if (s === "warning" || s === "warn" || s === "medium") return "amber";
  if (s === "healthy" || s === "ok" || s === "low") return "green";
  return "neutral";
}

function usageClass(percent: number): string {
  if (percent >= 90) return "text-red-700 dark:text-red-400";
  if (percent >= 70) return "text-amber-700 dark:text-amber-400";
  return "text-foreground";
}

export function TabsOverview({
  snapshot,
  loading,
  diagnosis,
  diagnosing,
  onDiagnose,
}: TabsOverviewProps) {
  if (loading && !snapshot) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
          <Skeleton className="h-28" />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (!snapshot) {
    return null;
  }

  const memPercent = percentOf(snapshot.memory.usedBytes, snapshot.memory.totalBytes);
  const swapPercent = percentOf(snapshot.memory.swapUsedBytes, snapshot.memory.swapTotalBytes);
  const gpus = snapshot.gpus ?? [];
  const primaryGpu = gpus[0] ?? null;
  const history = snapshot.history ?? [];

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>CPU usage</span>
            <Cpu size={14} aria-hidden="true" />
          </div>
          <p className={cn("mt-2 text-2xl font-medium tabular-nums", usageClass(snapshot.cpu.usagePercent))}>
            {snapshot.cpu.usagePercent.toFixed(1)}%
          </p>
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            {snapshot.cpu.cores} {snapshot.cpu.cores === 1 ? "core" : "cores"} · Load{" "}
            {snapshot.cpu.load1.toFixed(2)}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>RAM &amp; swap</span>
            <MemoryStick size={14} aria-hidden="true" />
          </div>
          <p className={cn("mt-2 text-2xl font-medium tabular-nums", usageClass(memPercent))}>
            {memPercent.toFixed(1)}%
          </p>
          <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
            {formatBytes(snapshot.memory.usedBytes)} / {formatBytes(snapshot.memory.totalBytes)} · Swap{" "}
            {snapshot.memory.swapTotalBytes > 0
              ? `${formatBytes(snapshot.memory.swapUsedBytes)} (${swapPercent.toFixed(0)}%)`
              : "off"}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>GPU</span>
            <Cpu size={14} aria-hidden="true" />
          </div>
          <p
            className={cn(
              "mt-2 text-2xl font-medium tabular-nums",
              primaryGpu ? usageClass(primaryGpu.utilPercent) : "text-muted-foreground",
            )}
          >
            {primaryGpu ? `${primaryGpu.utilPercent.toFixed(1)}%` : "N/A"}
          </p>
          <p className="mt-1 truncate text-xs tabular-nums text-muted-foreground">
            {primaryGpu
              ? primaryGpu.memoryTotalBytes > 0
                ? `${formatBytes(primaryGpu.memoryUsedBytes)} / ${formatBytes(primaryGpu.memoryTotalBytes)} VRAM`
                : primaryGpu.name
              : "No GPU telemetry"}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Network throughput</span>
            <Network size={14} aria-hidden="true" />
          </div>
          <p className="mt-2 text-xl font-medium tabular-nums text-foreground">
            ↓ {formatBytes(snapshot.network.totalRxBps)}/s
          </p>
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            ↑ {formatBytes(snapshot.network.totalTxBps)}/s · {snapshot.network.interfaces.length} iface
            {snapshot.network.interfaces.length === 1 ? "" : "s"}
          </p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Disk I/O</span>
            <HardDrive size={14} aria-hidden="true" />
          </div>
          <p className="mt-2 text-xl font-medium tabular-nums text-foreground">
            {formatBytes(snapshot.diskIo.totalReadBps + snapshot.diskIo.totalWriteBps)}/s
          </p>
          <p className="mt-1 text-xs tabular-nums text-muted-foreground">
            {Math.round(snapshot.diskIo.totalIops).toLocaleString()} IOPS ·{" "}
            {snapshot.diskIo.avgLatencyMs.toFixed(1)} ms avg
          </p>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <MetricChart
          title="CPU, GPU & Load"
          subtitle={`Window ${snapshot.range} · 1m load ${snapshot.cpu.load1.toFixed(2)}`}
          min={0}
          series={[
            {
              id: "cpu",
              label: "CPU %",
              color: "#3b82f6",
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.cpuPercent })),
            },
            {
              id: "gpu",
              label: "GPU %",
              color: "#ec4899",
              fillOpacity: 0.08,
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.gpuPercent ?? 0 })),
            },
            {
              id: "load1",
              label: "Load 1m",
              color: "#f59e0b",
              fillOpacity: 0.08,
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.load1 })),
            },
          ]}
          formatValue={(v) => v.toFixed(1)}
        />

        <MetricChart
          title="Memory"
          subtitle={`${formatBytes(snapshot.memory.usedBytes)} used of ${formatBytes(snapshot.memory.totalBytes)}`}
          min={0}
          max={100}
          unit="%"
          series={[
            {
              id: "mem",
              label: "RAM %",
              color: "#8b5cf6",
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.memPercent })),
            },
            {
              id: "swap",
              label: "Swap %",
              color: "#f59e0b",
              fillOpacity: 0.08,
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.swapPercent })),
            },
          ]}
          formatValue={(v) => `${v.toFixed(1)}%`}
        />

        <MetricChart
          title="Network throughput"
          subtitle={`Rx ${formatBytes(snapshot.network.totalRxBps)}/s · Tx ${formatBytes(snapshot.network.totalTxBps)}/s`}
          min={0}
          series={[
            {
              id: "rx",
              label: "Inbound (Rx)",
              color: "#10b981",
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.netRxBps })),
            },
            {
              id: "tx",
              label: "Outbound (Tx)",
              color: "#06b6d4",
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.netTxBps })),
            },
          ]}
          formatValue={(v) => `${formatBytes(v)}/s`}
        />

        <MetricChart
          title="Disk I/O"
          subtitle={`Read ${formatBytes(snapshot.diskIo.totalReadBps)}/s · Write ${formatBytes(snapshot.diskIo.totalWriteBps)}/s`}
          min={0}
          series={[
            {
              id: "read",
              label: "Read",
              color: "#3b82f6",
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.diskReadBps })),
            },
            {
              id: "write",
              label: "Write",
              color: "#ec4899",
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.diskWriteBps })),
            },
          ]}
          formatValue={(v) => `${formatBytes(v)}/s`}
        />
      </div>

      <Card>
        <CardHeader className="flex-wrap items-center gap-3 pb-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sparkles size={15} className="text-brand" aria-hidden="true" />
              <CardTitle>AI diagnostics</CardTitle>
              {diagnosis ? (
                <Badge variant={severityVariant(diagnosis.severity)}>{diagnosis.severity}</Badge>
              ) : null}
            </div>
            <CardDescription>
              {diagnosis
                ? `Generated ${relativeTime(diagnosis.generatedAt)}`
                : "Analyze current and historical telemetry for anomalies, bottlenecks, and root causes."}
            </CardDescription>
          </div>
          <Button variant="secondary" size="sm" loading={diagnosing} onClick={onDiagnose}>
            <Activity size={13} aria-hidden="true" />
            {diagnosis ? "Re-run diagnosis" : "AI Diagnose"}
          </Button>
        </CardHeader>
        <CardBody className="border-t border-border pt-4">
          {!diagnosis ? (
            <p className="text-xs text-muted-foreground">
              Click <span className="font-medium text-foreground">AI Diagnose</span> to inspect CPU, memory,
              disk I/O, network spikes, and service health across the selected window.
            </p>
          ) : (
            <div className="space-y-4">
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
            </div>
          )}
        </CardBody>
      </Card>

      <HealthScoreCard />
    </div>
  );
}
