"use client";

import type { MonitoringSnapshot } from "@/lib/types";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { MetricChart } from "@/components/monitoring/metric-chart";
import { MemoryOptCard } from "@/components/monitoring/memory-opt-card";
import { formatBytes, percentOf, titleCase } from "@/components/format";
import { cn } from "@/components/ui/cn";
import { Cpu, HardDrive, MemoryStick, Thermometer } from "lucide-react";

interface TabsResourcesProps {
  snapshot: MonitoringSnapshot | null;
  loading: boolean;
}

function sensorVariant(status: string): BadgeVariant {
  const s = status.toLowerCase();
  if (s === "ok" || s === "healthy" || s === "normal") return "green";
  if (s === "warn" || s === "warning") return "amber";
  if (s === "critical" || s === "error" || s === "fail") return "red";
  return "neutral";
}

function barTone(percent: number): string {
  if (percent >= 90) return "bg-red-500";
  if (percent >= 70) return "bg-amber-500";
  return "bg-blue-500";
}

export function TabsResources({ snapshot, loading }: TabsResourcesProps) {
  if (loading && !snapshot) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-52" />
        <Skeleton className="h-64" />
        <Skeleton className="h-56" />
      </div>
    );
  }

  if (!snapshot) return null;

  const { cpu, memory, diskIo, hardware, history } = snapshot;
  const totalMem = Math.max(1, memory.totalBytes);
  // Compute non-overlapping stacked segments of physical RAM
  const activeUsed = Math.max(0, memory.usedBytes - memory.buffersBytes - memory.cachedBytes);
  const usedPct = (activeUsed / totalMem) * 100;
  const buffersPct = (memory.buffersBytes / totalMem) * 100;
  const cachedPct = (memory.cachedBytes / totalMem) * 100;
  const swapPct = percentOf(memory.swapUsedBytes, memory.swapTotalBytes);

  return (
    <div className="space-y-4">
      {/* CPU Breakdown + Load Averages + Per-Core Grid */}
      <Card>
        <CardHeader className="flex-wrap items-center gap-3 pb-3">
          <div className="flex items-center gap-2">
            <Cpu size={15} className="text-muted-foreground" aria-hidden="true" />
            <div>
              <CardTitle>CPU &amp; per-core utilization</CardTitle>
              <CardDescription className="tabular-nums">
                {cpu.cores} {cpu.cores === 1 ? "core" : "cores"} · Overall {cpu.usagePercent.toFixed(1)}%
              </CardDescription>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums">
            <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-1">
              <span className="text-muted-foreground">Load </span>
              <span className="font-mono font-medium text-foreground">
                {cpu.load1.toFixed(2)} / {cpu.load5.toFixed(2)} / {cpu.load15.toFixed(2)}
              </span>
            </div>
            <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-1">
              <span className="text-muted-foreground">User </span>
              <span className="font-mono font-medium text-foreground">{cpu.userPercent.toFixed(1)}%</span>
              <span className="mx-1.5 text-border">|</span>
              <span className="text-muted-foreground">System </span>
              <span className="font-mono font-medium text-foreground">{cpu.systemPercent.toFixed(1)}%</span>
              <span className="mx-1.5 text-border">|</span>
              <span className="text-muted-foreground">IOwait </span>
              <span className="font-mono font-medium text-foreground">{cpu.iowaitPercent.toFixed(1)}%</span>
            </div>
          </div>
        </CardHeader>
        <CardBody className="border-t border-border pt-4">
          {cpu.perCore.length === 0 ? (
            <p className="text-xs text-muted-foreground">No per-core telemetry available.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4 xl:grid-cols-6">
              {cpu.perCore.map((core) => (
                <div
                  key={core.core}
                  className="rounded-lg border border-border bg-muted/20 p-3"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono text-muted-foreground">Core {core.core}</span>
                    <span className="font-mono font-medium tabular-nums text-foreground">
                      {core.usagePercent.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full transition-all", barTone(core.usagePercent))}
                      style={{ width: `${Math.min(100, Math.max(0, core.usagePercent))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>

      {/* Memory Breakdown + History */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <MemoryStick size={15} className="text-muted-foreground" aria-hidden="true" />
              <div>
                <CardTitle>Memory breakdown</CardTitle>
                <CardDescription className="tabular-nums">
                  {formatBytes(memory.usedBytes)} used of {formatBytes(memory.totalBytes)} ·{" "}
                  {formatBytes(memory.availableBytes)} available
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardBody className="space-y-4 border-t border-border pt-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs tabular-nums">
                <span className="text-muted-foreground">Physical RAM</span>
                <span className="font-mono font-medium text-foreground">
                  {percentOf(memory.usedBytes, memory.totalBytes).toFixed(1)}%
                </span>
              </div>
              <div className="flex h-3 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="bg-violet-500 transition-all"
                  style={{ width: `${Math.min(100, usedPct)}%` }}
                  title={`Active: ${formatBytes(activeUsed)}`}
                />
                <div
                  className="bg-blue-500 transition-all"
                  style={{ width: `${Math.min(100, buffersPct)}%` }}
                  title={`Buffers: ${formatBytes(memory.buffersBytes)}`}
                />
                <div
                  className="bg-emerald-500 transition-all"
                  style={{ width: `${Math.min(100, cachedPct)}%` }}
                  title={`Cached: ${formatBytes(memory.cachedBytes)}`}
                />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs tabular-nums sm:grid-cols-4">
                <div className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-violet-500" />
                  <span className="text-muted-foreground">Used:</span>
                  <span className="font-mono text-foreground">{formatBytes(activeUsed)}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-blue-500" />
                  <span className="text-muted-foreground">Buffers:</span>
                  <span className="font-mono text-foreground">{formatBytes(memory.buffersBytes)}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-emerald-500" />
                  <span className="text-muted-foreground">Cache:</span>
                  <span className="font-mono text-foreground">{formatBytes(memory.cachedBytes)}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-muted-foreground/40" />
                  <span className="text-muted-foreground">Free:</span>
                  <span className="font-mono text-foreground">{formatBytes(memory.freeBytes)}</span>
                </div>
              </div>
            </div>

            <div className="border-t border-border pt-3">
              <div className="mb-1.5 flex items-center justify-between text-xs tabular-nums">
                <span className="text-muted-foreground">Swap space</span>
                <span className="font-mono font-medium text-foreground">
                  {memory.swapTotalBytes > 0
                    ? `${formatBytes(memory.swapUsedBytes)} / ${formatBytes(memory.swapTotalBytes)} (${swapPct.toFixed(1)}%)`
                    : "Disabled"}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={cn("h-full rounded-full transition-all", swapPct >= 80 ? "bg-amber-500" : "bg-amber-400")}
                  style={{ width: `${Math.min(100, swapPct)}%` }}
                />
              </div>
            </div>
          </CardBody>
        </Card>

        <MetricChart
          title="Memory & swap history"
          subtitle={`Window ${snapshot.range}`}
          min={0}
          max={100}
          unit="%"
          series={[
            {
              id: "ram",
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
      </div>

      {/* Disk I/O Per-Device Table + History */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="overflow-hidden">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <HardDrive size={15} className="text-muted-foreground" aria-hidden="true" />
              <div>
                <CardTitle>Disk I/O by device</CardTitle>
                <CardDescription className="tabular-nums">
                  {Math.round(diskIo.totalIops).toLocaleString()} total IOPS ·{" "}
                  {diskIo.avgLatencyMs.toFixed(1)} ms avg latency
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <div className="overflow-x-auto border-t border-border">
            <table aria-label="Disk I/O per device" className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-[11px] text-muted-foreground">
                  <th scope="col" className="px-5 py-2.5 font-medium">
                    Device
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    Read
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    Write
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    IOPS (R/W)
                  </th>
                  <th scope="col" className="px-5 py-2.5 text-right font-medium">
                    Latency
                  </th>
                </tr>
              </thead>
              <tbody>
                {diskIo.devices.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-6 text-center text-xs text-muted-foreground">
                      No block devices reported.
                    </td>
                  </tr>
                ) : (
                  diskIo.devices.map((dev) => (
                    <tr
                      key={dev.device}
                      className="border-b border-border/60 last:border-0 hover:bg-muted/30"
                    >
                      <td className="px-5 py-2.5 font-mono text-xs font-medium text-foreground">
                        {dev.device}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-foreground">
                        {formatBytes(dev.readBps)}/s
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-foreground">
                        {formatBytes(dev.writeBps)}/s
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {Math.round(dev.readIops)} / {Math.round(dev.writeIops)}
                      </td>
                      <td className="px-5 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {dev.latencyMs.toFixed(1)} ms
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>

        <MetricChart
          title="Disk I/O throughput"
          subtitle={`Window ${snapshot.range}`}
          min={0}
          series={[
            {
              id: "disk-read",
              label: "Read",
              color: "#3b82f6",
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.diskReadBps })),
            },
            {
              id: "disk-write",
              label: "Write",
              color: "#ec4899",
              data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.diskWriteBps })),
            },
          ]}
          formatValue={(v) => `${formatBytes(v)}/s`}
        />
      </div>

      {/* Hardware Sensors */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Thermometer size={15} className="text-muted-foreground" aria-hidden="true" />
            <div>
              <CardTitle>Hardware sensors</CardTitle>
              <CardDescription>Thermal zones and storage health telemetry.</CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardBody className="border-t border-border pt-4">
          {hardware.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              No hardware sensors exposed by this host or virtualized kernel.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {hardware.map((sensor, idx) => (
                <div
                  key={`${sensor.name}-${idx}`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-foreground">{sensor.name}</p>
                    <p className="text-[11px] text-muted-foreground">{titleCase(sensor.type)}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-xs font-medium tabular-nums text-foreground">
                      {sensor.value.toFixed(1)} {sensor.unit}
                    </span>
                    <Badge variant={sensorVariant(sensor.status)}>{titleCase(sensor.status)}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>

      {(snapshot.gpus ?? []).length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Cpu size={16} className="text-brand" aria-hidden="true" />
              GPU utilization &amp; VRAM
            </CardTitle>
            <CardDescription>Detected graphics processors and memory usage.</CardDescription>
          </CardHeader>
          <CardBody>
            <div className="grid gap-3 sm:grid-cols-2">
              {(snapshot.gpus ?? []).map((gpu) => (
                <div
                  key={`${gpu.index}-${gpu.name}`}
                  className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-foreground">
                      GPU {gpu.index}: {gpu.name}
                    </span>
                    <Badge variant="neutral">{gpu.vendor}</Badge>
                  </div>
                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span className="text-muted-foreground">
                      VRAM: {gpu.memoryTotalBytes > 0 ? `${formatBytes(gpu.memoryUsedBytes)} / ${formatBytes(gpu.memoryTotalBytes)}` : "Shared"}
                    </span>
                    <span className="font-medium text-foreground">
                      {gpu.utilPercent.toFixed(1)}%{gpu.tempCelsius > 0 ? ` · ${gpu.tempCelsius.toFixed(0)}°C` : ""}
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full transition-all", barTone(gpu.utilPercent))}
                      style={{ width: `${Math.min(100, Math.max(0, gpu.utilPercent))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      ) : null}

      <MemoryOptCard />
    </div>
  );
}
