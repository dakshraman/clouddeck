"use client";

import { useCallback, useEffect, useState } from "react";
import type { MemoryOptResult, MemoryOptStatus } from "@/lib/types";
import { apiFetch, apiPost } from "@/components/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";
import { formatBytes } from "@/components/format";
import { Check, Copy, Cpu, HardDrive, Layers, Terminal } from "lucide-react";

export function MemoryOptCard() {
  const [status, setStatus] = useState<MemoryOptStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [swappiness, setSwappiness] = useState(80);
  const [zramMb, setZramMb] = useState(512);
  const [swapGb, setSwapGb] = useState(2);

  const [serviceName, setServiceName] = useState("codebase-memory-mcp");
  const [memHigh, setMemHigh] = useState("128M");
  const [memMax, setMemMax] = useState("256M");
  const [swapMax, setSwapMax] = useState("2G");
  const [generatedCmd, setGeneratedCmd] = useState("");
  const [copied, setCopied] = useState(false);

  const loadStatus = useCallback(async () => {
    try {
      const data = await apiFetch<MemoryOptStatus>("/api/monitoring/memory-opt");
      setStatus(data);
      setSwappiness(data.swappiness);
      if (data.zramSizeMb > 0) setZramMb(data.zramSizeMb);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load memory optimization status", {
        id: "monitoring-mem-opt-error",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function runAction(action: string, payload: Record<string, unknown>) {
    setBusyAction(action);
    try {
      const res = await apiPost<MemoryOptResult>("/api/monitoring/memory-opt", {
        action,
        ...payload,
      });
      setStatus(res.status);
      if (res.command) {
        setGeneratedCmd(res.command);
      }
      toast.success(res.message);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Memory optimization failed");
    } finally {
      setBusyAction(null);
    }
  }

  async function copyCommand() {
    const cmd =
      generatedCmd ||
      `systemd-run --user --scope -p MemoryHigh=${memHigh} -p MemoryMax=${memMax} -p MemorySwapMax=${swapMax} ${serviceName}`;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      toast.success("Copied systemd-run command");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  }

  if (loading || !status) {
    return null;
  }

  const previewCommand =
    generatedCmd ||
    `systemd-run --user --scope -p MemoryHigh=${memHigh} -p MemoryMax=${memMax} -p MemorySwapMax=${swapMax} ${serviceName}`;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Layers size={16} className="text-brand" aria-hidden="true" />
              Memory, ZRAM &amp; cgroups v2 optimization
            </CardTitle>
            <CardDescription className="mt-1">
              Encourage idle MCP servers and background workers to offload inactive pages to ZRAM or SSD swap.
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={status.cgroupV2 ? "green" : "neutral"}>
              cgroups v2: {status.cgroupV2 ? "Active" : "Unavailable"}
            </Badge>
            <Badge variant={status.zramEnabled ? "green" : "amber"}>
              ZRAM: {status.zramEnabled ? `${status.zramSizeMb} MB` : "Off"}
            </Badge>
            <Badge variant={status.swapTotalBytes > 0 ? "neutral" : "amber"}>
              Swap: {status.swapTotalBytes > 0 ? formatBytes(status.swapTotalBytes) : "None"}
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardBody className="space-y-5">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-foreground">Kernel swappiness</span>
              <span className="font-mono text-xs text-muted-foreground">vm.swappiness={status.swappiness}</span>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={0}
                max={200}
                value={swappiness}
                onChange={(e) => setSwappiness(Number(e.target.value) || 0)}
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                variant="secondary"
                loading={busyAction === "swappiness"}
                onClick={() => void runAction("swappiness", { swappiness })}
              >
                Apply
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Values 80–100 encourage inactive MCP/worker RAM to page to swap.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Cpu size={13} className="text-brand" aria-hidden="true" />
                ZRAM compressed RAM
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                {status.zramEnabled ? `${status.zramSizeMb} MB` : "Disabled"}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={128}
                max={16384}
                step={128}
                value={zramMb}
                onChange={(e) => setZramMb(Number(e.target.value) || 512)}
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                variant="secondary"
                loading={busyAction === "zram"}
                onClick={() => void runAction("zram", { zramSizeMb: zramMb })}
              >
                Enable (MB)
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Fast in-RAM zstd-compressed swap with priority 100.
            </p>
          </div>

          <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <HardDrive size={13} className="text-brand" aria-hidden="true" />
                Disk swapfile (/swapfile)
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                {formatBytes(status.swapUsedBytes)} / {formatBytes(status.swapTotalBytes)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Input
                type="number"
                min={1}
                max={32}
                value={swapGb}
                onChange={(e) => setSwapGb(Number(e.target.value) || 2)}
                className="h-8 text-xs"
              />
              <Button
                size="sm"
                variant="secondary"
                loading={busyAction === "swapfile"}
                onClick={() => void runAction("swapfile", { swapSizeGb: swapGb })}
              >
                Create (GB)
              </Button>
            </div>
            <p className="text-[11px] text-muted-foreground">
              SSD-backed swap for MemoryHigh / MemorySwapMax cgroup paging.
            </p>
          </div>
        </div>

        <div className="rounded-lg border border-border bg-muted/10 p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-foreground">
              <Terminal size={14} className="text-brand" aria-hidden="true" />
              Per-process cgroup v2 limit builder (MCP servers &amp; workers)
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={busyAction === "cgroup_limit"}
              onClick={() =>
                void runAction("cgroup_limit", {
                  serviceName,
                  memoryHigh: memHigh,
                  memoryMax: memMax,
                  memorySwapMax: swapMax,
                })
              }
            >
              Generate command
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <div className="space-y-1">
              <Label htmlFor="cg-cmd" className="text-[11px]">Process / MCP binary</Label>
              <Input id="cg-cmd" value={serviceName} onChange={(e) => setServiceName(e.target.value)} className="h-8 font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cg-high" className="text-[11px]">MemoryHigh (soft)</Label>
              <Input id="cg-high" value={memHigh} onChange={(e) => setMemHigh(e.target.value)} className="h-8 font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cg-max" className="text-[11px]">MemoryMax (hard)</Label>
              <Input id="cg-max" value={memMax} onChange={(e) => setMemMax(e.target.value)} className="h-8 font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cg-swap" className="text-[11px]">MemorySwapMax</Label>
              <Input id="cg-swap" value={swapMax} onChange={(e) => setSwapMax(e.target.value)} className="h-8 font-mono text-xs" />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-card px-3 py-2">
            <code className="truncate font-mono text-xs text-foreground">{previewCommand}</code>
            <button
              type="button"
              onClick={() => void copyCommand()}
              className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              aria-label="Copy systemd-run command"
            >
              {copied ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
            </button>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
