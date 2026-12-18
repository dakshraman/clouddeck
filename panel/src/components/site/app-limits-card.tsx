"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiDelete, apiFetch, apiPut } from "@/components/api";
import { toast } from "@/components/ui/toaster";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Cpu,
  Eye,
  Gauge,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
} from "lucide-react";

export interface AppResourceLimits {
  domain: string;
  memoryHighMB: number;
  memoryMaxMB: number;
  cpuQuotaPercent: number;
  supported: boolean;
  unsupportedReason?: string;
  active: boolean;
  attributionMode: "isolated" | "shared_pool" | string;
  targetUnits?: string[];
  protectedUnits?: string[];
  canRollback?: boolean;
  updatedAt?: string;
}

export interface LimitsPreview {
  domain: string;
  current: AppResourceLimits;
  proposed: AppResourceLimits;
  targetUnits?: string[];
  protectedUnits?: string[];
  changes: string[];
  supported: boolean;
  unsupportedReason?: string;
  attributionMode: "isolated" | "shared_pool" | string;
  canApply: boolean;
}

function attributionVariant(mode: string): BadgeVariant {
  return mode === "isolated" ? "indigo" : "amber";
}

function capabilityVariant(supported: boolean): BadgeVariant {
  return supported ? "green" : "red";
}

export function AppLimitsCard({ domain }: { domain: string }) {
  const base = `/api/sites/${encodeURIComponent(domain)}/limits`;

  const [limits, setLimits] = useState<AppResourceLimits | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const [memoryHighMB, setMemoryHighMB] = useState("");
  const [memoryMaxMB, setMemoryMaxMB] = useState("");
  const [cpuQuotaPercent, setCpuQuotaPercent] = useState("");

  const [preview, setPreview] = useState<LimitsPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);

  const syncForm = useCallback((data: AppResourceLimits) => {
    setMemoryHighMB(data.memoryHighMB > 0 ? String(data.memoryHighMB) : "");
    setMemoryMaxMB(data.memoryMaxMB > 0 ? String(data.memoryMaxMB) : "");
    setCpuQuotaPercent(data.cpuQuotaPercent > 0 ? String(data.cpuQuotaPercent) : "");
  }, []);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const data = await apiFetch<AppResourceLimits>(base);
      setLimits(data);
      syncForm(data);
      setPreview(null);
    } catch (error) {
      setLoadFailed(true);
      toast.error("Failed to load resource limits", {
        id: `site-limits-${domain}`,
        description: error instanceof Error ? error.message : "Could not fetch resource limits",
      });
    }
  }, [base, domain, syncForm]);

  useEffect(() => {
    void load();
  }, [load]);

  function buildPayload() {
    return {
      memoryHighMB: Math.max(0, parseInt(memoryHighMB, 10) || 0),
      memoryMaxMB: Math.max(0, parseInt(memoryMaxMB, 10) || 0),
      cpuQuotaPercent: Math.max(0, parseInt(cpuQuotaPercent, 10) || 0),
    };
  }

  async function handlePreview() {
    const payload = buildPayload();
    if (payload.memoryHighMB === 0 && payload.memoryMaxMB === 0 && payload.cpuQuotaPercent === 0) {
      toast.error("Enter at least one limit to preview");
      return;
    }
    setPreviewing(true);
    try {
      const res = await apiPut<LimitsPreview>(`${base}?preview=true`, payload);
      setPreview(res);
      toast.info("Preview ready", {
        description: res.canApply
          ? `${res.targetUnits?.length ?? 0} isolated unit(s) will be updated.`
          : "Changes cannot be applied on this configuration.",
      });
    } catch (error) {
      toast.error("Failed to preview limits", {
        description: error instanceof Error ? error.message : "Could not preview limits",
      });
    } finally {
      setPreviewing(false);
    }
  }

  async function handleApply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const payload = buildPayload();
    if (payload.memoryHighMB === 0 && payload.memoryMaxMB === 0 && payload.cpuQuotaPercent === 0) {
      toast.error("Enter at least one limit to apply");
      return;
    }
    setApplying(true);
    try {
      const updated = await apiPut<AppResourceLimits>(base, payload);
      setLimits(updated);
      syncForm(updated);
      setPreview(null);
      toast.success("Resource limits applied", {
        description: `Updated ${updated.targetUnits?.length ?? 0} unit(s) for ${domain}.`,
      });
    } catch (error) {
      toast.error("Failed to apply resource limits", {
        description: error instanceof Error ? error.message : "Could not apply limits",
      });
    } finally {
      setApplying(false);
    }
  }

  async function handleRollback() {
    setRollingBack(true);
    try {
      const restored = await apiDelete<AppResourceLimits>(base);
      setLimits(restored);
      syncForm(restored);
      setPreview(null);
      toast.success("Resource limits rolled back", {
        description: restored.active
          ? "Restored previous resource limits."
          : "Cleared resource limit overrides.",
      });
    } catch (error) {
      toast.error("Failed to roll back limits", {
        description: error instanceof Error ? error.message : "Could not roll back limits",
      });
    } finally {
      setRollingBack(false);
    }
  }

  const busy = previewing || applying || rollingBack;
  const isIsolated = limits?.attributionMode === "isolated";
  const canApply = Boolean(limits?.supported && isIsolated);

  return (
    <Card className="border-border">
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <Gauge size={18} className="text-brand shrink-0" aria-hidden="true" />
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2">
                Application Resource Limits
                {limits && (
                  <>
                    <Badge variant={capabilityVariant(limits.supported)}>
                      {limits.supported ? "cgroups v2 Ready" : "Unsupported"}
                    </Badge>
                    <Badge variant={attributionVariant(limits.attributionMode)}>
                      {isIsolated ? "Isolated" : "Shared Pool"}
                    </Badge>
                    <Badge variant={limits.active ? "green" : "neutral"}>
                      {limits.active ? "Active" : "Inactive"}
                    </Badge>
                  </>
                )}
              </CardTitle>
              <CardDescription>
                Opt-in cgroup v2 CPU and memory caps for isolated application units. Panel, agent, and shared services remain protected.
              </CardDescription>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void load()}
            disabled={busy}
            aria-label="Refresh resource limits"
          >
            <RefreshCw size={14} />
          </Button>
        </div>
      </CardHeader>

      <CardBody className="space-y-4">
        {limits === null && !loadFailed ? (
          <div className="space-y-2">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : loadFailed && limits === null ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive flex items-center justify-between">
            <span>Unable to load application resource limits.</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : limits ? (
          <>
            {!limits.supported && (
              <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-amber-900 dark:text-amber-300 flex items-start gap-2">
                <ShieldAlert size={15} className="shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="font-medium">Host does not support cgroup resource limits</p>
                  <p className="mt-0.5 opacity-90">
                    {limits.unsupportedReason || "cgroups v2, systemctl, or systemd-run is unavailable."}
                  </p>
                </div>
              </div>
            )}

            {limits.supported && !isIsolated && (
              <div className="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground flex items-start gap-2">
                <Shield size={15} className="shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <div>
                  <p className="font-medium text-foreground">Shared service pool detected</p>
                  <p className="mt-0.5">
                    This site has no dedicated app or worker systemd units. Shared system services (nginx, PHP-FPM, agent, panel) are protected from per-site limits.
                  </p>
                </div>
              </div>
            )}

            <form onSubmit={handleApply} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`mem-high-${domain}`}>Memory High (MB)</Label>
                  <Input
                    id={`mem-high-${domain}`}
                    type="number"
                    min={0}
                    max={1048576}
                    placeholder="e.g. 256"
                    value={memoryHighMB}
                    onChange={(e) => setMemoryHighMB(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`mem-max-${domain}`}>Memory Max (MB)</Label>
                  <Input
                    id={`mem-max-${domain}`}
                    type="number"
                    min={0}
                    max={1048576}
                    placeholder="e.g. 512"
                    value={memoryMaxMB}
                    onChange={(e) => setMemoryMaxMB(e.target.value)}
                    disabled={busy}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={`cpu-quota-${domain}`}>CPU Quota (%)</Label>
                  <Input
                    id={`cpu-quota-${domain}`}
                    type="number"
                    min={0}
                    max={6400}
                    placeholder="e.g. 100"
                    value={cpuQuotaPercent}
                    onChange={(e) => setCpuQuotaPercent(e.target.value)}
                    disabled={busy}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handlePreview()}
                  disabled={busy}
                >
                  {previewing ? <Spinner size={14} /> : <Eye size={14} />}
                  Preview
                </Button>

                <Button
                  type="submit"
                  size="sm"
                  disabled={busy || !canApply}
                >
                  {applying ? <Spinner size={14} /> : <Cpu size={14} />}
                  Apply Limits
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleRollback()}
                  disabled={busy || !limits.supported || (!limits.active && !limits.canRollback)}
                >
                  {rollingBack ? <Spinner size={14} /> : <RotateCcw size={14} />}
                  Undo / Rollback
                </Button>
              </div>
            </form>

            {preview && (
              <div className="rounded-md border border-border bg-muted/30 p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">Proposed Changes Preview</span>
                  <Badge variant={preview.canApply ? "green" : "amber"}>
                    {preview.canApply ? "Ready to apply" : "Blocked"}
                  </Badge>
                </div>
                <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                  {preview.changes.map((change, idx) => (
                    <li key={idx}>{change}</li>
                  ))}
                </ul>
                {preview.targetUnits && preview.targetUnits.length > 0 && (
                  <p className="text-muted-foreground">
                    <span className="font-medium text-foreground">Target units:</span>{" "}
                    {preview.targetUnits.join(", ")}
                  </p>
                )}
              </div>
            )}

            {limits.targetUnits && limits.targetUnits.length > 0 && (
              <div className="text-xs text-muted-foreground">
                <span className="font-medium text-foreground">Isolated units:</span>{" "}
                {limits.targetUnits.join(", ")}
              </div>
            )}
          </>
        ) : null}
      </CardBody>
    </Card>
  );
}
