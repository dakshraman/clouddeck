"use client";

import type { MonitoringSnapshot } from "@/lib/types";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { MetricChart } from "@/components/monitoring/metric-chart";
import { formatBytes } from "@/components/format";
import { ArrowDownLeft, ArrowUpRight, Network } from "lucide-react";

interface TabsNetworkProps {
  snapshot: MonitoringSnapshot | null;
  loading: boolean;
}

export function TabsNetwork({ snapshot, loading }: TabsNetworkProps) {
  if (loading && !snapshot) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
          <Skeleton className="h-24" />
        </div>
        <Skeleton className="h-64" />
        <Skeleton className="h-48" />
      </div>
    );
  }

  if (!snapshot) return null;

  const { network, history } = snapshot;
  const totalRxCumulative = network.interfaces.reduce((sum, iface) => sum + iface.rxTotalBytes, 0);
  const totalTxCumulative = network.interfaces.reduce((sum, iface) => sum + iface.txTotalBytes, 0);

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Inbound rate (Rx)</span>
            <ArrowDownLeft size={14} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-medium tabular-nums text-foreground">
            {formatBytes(network.totalRxBps)}/s
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Live across all interfaces</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Outbound rate (Tx)</span>
            <ArrowUpRight size={14} className="text-cyan-600 dark:text-cyan-400" aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-medium tabular-nums text-foreground">
            {formatBytes(network.totalTxBps)}/s
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Live across all interfaces</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Cumulative received</span>
            <Network size={14} aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-medium tabular-nums text-foreground">
            {formatBytes(totalRxCumulative)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Since boot</p>
        </Card>

        <Card className="p-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Cumulative transmitted</span>
            <Network size={14} aria-hidden="true" />
          </div>
          <p className="mt-2 text-2xl font-medium tabular-nums text-foreground">
            {formatBytes(totalTxCumulative)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">Since boot</p>
        </Card>
      </div>

      <MetricChart
        title="Network throughput"
        subtitle={`Window ${snapshot.range} · Rx ${formatBytes(network.totalRxBps)}/s · Tx ${formatBytes(network.totalTxBps)}/s`}
        height={220}
        min={0}
        series={[
          {
            id: "net-rx",
            label: "Inbound (Rx)",
            color: "#10b981",
            data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.netRxBps })),
          },
          {
            id: "net-tx",
            label: "Outbound (Tx)",
            color: "#06b6d4",
            data: history.map((pt) => ({ timestamp: pt.timestamp, value: pt.netTxBps })),
          },
        ]}
        formatValue={(v) => `${formatBytes(v)}/s`}
      />

      <Card className="overflow-hidden">
        <CardHeader className="pb-3">
          <div>
            <CardTitle>Network interfaces</CardTitle>
            <CardDescription>
              Per-interface throughput, packet rates, and cumulative transfer totals.
            </CardDescription>
          </div>
        </CardHeader>
        <div className="overflow-x-auto border-t border-border">
          <table aria-label="Network interfaces" className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-[11px] text-muted-foreground">
                <th scope="col" className="px-5 py-3 font-medium">
                  Interface
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Rx rate
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Tx rate
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Rx packets/s
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Tx packets/s
                </th>
                <th scope="col" className="px-3 py-3 text-right font-medium">
                  Total Rx
                </th>
                <th scope="col" className="px-5 py-3 text-right font-medium">
                  Total Tx
                </th>
              </tr>
            </thead>
            <tbody>
              {network.interfaces.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-xs text-muted-foreground">
                    No network interfaces reported.
                  </td>
                </tr>
              ) : (
                network.interfaces.map((iface) => (
                  <tr
                    key={iface.name}
                    className="border-b border-border/60 last:border-0 hover:bg-muted/30"
                  >
                    <td className="px-5 py-3 font-mono text-xs font-medium text-foreground">
                      {iface.name}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-emerald-700 dark:text-emerald-400">
                      {formatBytes(iface.rxBps)}/s
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-cyan-700 dark:text-cyan-400">
                      {formatBytes(iface.txBps)}/s
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {Math.round(iface.rxPacketsPerSec).toLocaleString()}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {Math.round(iface.txPacketsPerSec).toLocaleString()}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                      {formatBytes(iface.rxTotalBytes)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs tabular-nums text-foreground">
                      {formatBytes(iface.txTotalBytes)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
