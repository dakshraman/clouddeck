"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Cpu,
  Database,
  Eye,
  Gauge,
  HardDrive,
  Info,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import { apiFetch } from "@/components/api";
import { PageHeader } from "@/components/page-header";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";

export type OptimizationStatus = "optimal" | "recommended" | "unsupported";

export interface MemoryBudget {
  totalMb: number;
  reservedOsMb: number;
  reservedPanelAgentMb: number;
  reservedTotalMb: number;
  availableAppsMb: number;
  phpFpmBudgetMb: number;
  mariadbBudgetMb: number;
  redisBudgetMb: number;
  headroomMb: number;
  lowMemoryMode: boolean;
  notes?: string[];
}

export interface OptimizationItem {
  id: string;
  category: string;
  title: string;
  evidence: string;
  recommendation: string;
  expectedBenefit: string;
  tradeOffs: string;
  prerequisites?: string[];
  reversible: boolean;
  rollbackHint?: string;
  requiresExplicitSelection: boolean;
  status: OptimizationStatus;
  unsupportedReason?: string;
  previewDiff: string;
}

export interface OptimizationReport {
  generatedAt: string;
  dryRun: boolean;
  memoryBudget: MemoryBudget;
  items: OptimizationItem[];
  summary: {
    total: number;
    optimal: number;
    recommended: number;
    unsupported: number;
  };
}

interface ApplyResult {
  id: string;
  previewOnly: boolean;
  applied: boolean;
  status: OptimizationStatus;
  previewDiff: string;
  revisionId?: string;
  message: string;
  reversible: boolean;
}

const STATUS_BADGE: Record<OptimizationStatus, { variant: BadgeVariant; label: string }> = {
  optimal: { variant: "green", label: "Optimal" },
  recommended: { variant: "amber", label: "Recommended" },
  unsupported: { variant: "neutral", label: "Unsupported" },
};

function CategoryIcon({ category }: { category: string }) {
  switch (category) {
    case "database":
      return <Database className="h-4 w-4 text-muted-foreground" />;
    case "memory":
      return <Cpu className="h-4 w-4 text-muted-foreground" />;
    case "storage":
      return <HardDrive className="h-4 w-4 text-muted-foreground" />;
    case "services":
      return <Server className="h-4 w-4 text-muted-foreground" />;
    case "cache":
      return <Zap className="h-4 w-4 text-muted-foreground" />;
    default:
      return <Gauge className="h-4 w-4 text-muted-foreground" />;
  }
}

function pct(part: number, total: number): number {
  if (!total || total <= 0) return 0;
  return Math.max(0, Math.min(100, (part / total) * 100));
}

export function OptimizationView() {
  const [report, setReport] = useState<OptimizationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | OptimizationStatus>("all");

  const [previewItem, setPreviewItem] = useState<OptimizationItem | null>(null);
  const [previewDiff, setPreviewDiff] = useState<string>("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);

  const loadReport = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<OptimizationReport>("/api/optimization");
      setReport(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to load optimization audit";
      setError(msg);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadReport(false);
  }, [loadReport]);

  const filteredItems = useMemo(() => {
    if (!report) return [];
    if (filter === "all") return report.items;
    return report.items.filter((item) => item.status === filter);
  }, [report, filter]);

  async function handlePreview(item: OptimizationItem) {
    setPreviewItem(item);
    setPreviewDiff(item.previewDiff);
    setPreviewLoading(true);
    try {
      const res = await apiFetch<ApplyResult>("/api/optimization", {
        method: "POST",
        body: JSON.stringify({ id: item.id, previewOnly: true }),
      });
      setPreviewDiff(res.previewDiff || item.previewDiff);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to generate preview";
      toast.error(msg);
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleApply(item: OptimizationItem) {
    setApplyingId(item.id);
    try {
      const res = await apiFetch<ApplyResult>("/api/optimization", {
        method: "POST",
        body: JSON.stringify({ id: item.id, previewOnly: false }),
      });
      if (res.applied) {
        toast.success(
          res.revisionId
            ? `${res.message} (Revision ${res.revisionId})`
            : res.message,
        );
      } else {
        toast.info(res.message);
      }
      setPreviewItem(null);
      await loadReport(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to apply optimization";
      toast.error(msg);
    } finally {
      setApplyingId(null);
    }
  }

  const budget = report?.memoryBudget;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Server Optimization Center"
        description="Whole-host memory budgeting and preview-first stack tuning with rollback tracking."
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadReport(true)}
            loading={refreshing}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Re-run audit
          </Button>
        }
      />

      {error ? (
        <Alert variant="error">
          <div>
            <p className="font-medium">Unable to load optimization report</p>
            <p className="mt-0.5 text-xs opacity-90">{error}</p>
          </div>
        </Alert>
      ) : null}

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-44 w-full rounded-xl" />
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-52 w-full rounded-xl" />
            <Skeleton className="h-52 w-full rounded-xl" />
          </div>
        </div>
      ) : report && budget ? (
        <>
          {report.dryRun ? (
            <Alert variant="info">
              <div>
                <p className="font-medium">Dry-run mode active</p>
                <p className="mt-0.5 text-xs opacity-90">
                  Agent is running in dry-run mode. Optimization previews and configuration revisions are simulated safely without modifying host system files.
                </p>
              </div>
            </Alert>
          ) : null}

          <Card>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-brand" />
                  Whole-Host Memory Budget
                </CardTitle>
                <CardDescription>
                  Total RAM: {budget.totalMb} MB · Reserved OS/Panel/Agent: {budget.reservedTotalMb} MB · Available for workloads: {budget.availableAppsMb} MB
                </CardDescription>
              </div>
              {budget.lowMemoryMode ? (
                <Badge variant="amber">Low-memory mode (&le;768 MB)</Badge>
              ) : (
                <Badge variant="green">Balanced headroom</Badge>
              )}
            </CardHeader>
            <CardBody className="space-y-4">
              <div
                className="flex h-4 w-full overflow-hidden rounded-full bg-muted"
                role="img"
                aria-label="Host memory budget allocation bar"
              >
                <div
                  className="bg-slate-500 transition-all"
                  style={{ width: `${pct(budget.reservedTotalMb, budget.totalMb)}%` }}
                  title={`Reserved OS/Panel/Agent: ${budget.reservedTotalMb} MB`}
                />
                <div
                  className="bg-indigo-500 transition-all"
                  style={{ width: `${pct(budget.phpFpmBudgetMb, budget.totalMb)}%` }}
                  title={`PHP-FPM budget: ${budget.phpFpmBudgetMb} MB`}
                />
                <div
                  className="bg-emerald-500 transition-all"
                  style={{ width: `${pct(budget.mariadbBudgetMb, budget.totalMb)}%` }}
                  title={`MariaDB budget: ${budget.mariadbBudgetMb} MB`}
                />
                <div
                  className="bg-amber-500 transition-all"
                  style={{ width: `${pct(budget.redisBudgetMb, budget.totalMb)}%` }}
                  title={`Redis budget: ${budget.redisBudgetMb} MB`}
                />
                <div
                  className="bg-sky-400/70 transition-all"
                  style={{ width: `${pct(budget.headroomMb, budget.totalMb)}%` }}
                  title={`Headroom: ${budget.headroomMb} MB`}
                />
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-slate-500" />
                  <span className="text-muted-foreground">Reserved:</span>
                  <span className="font-medium">{budget.reservedTotalMb} MB</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-indigo-500" />
                  <span className="text-muted-foreground">PHP-FPM:</span>
                  <span className="font-medium">{budget.phpFpmBudgetMb} MB</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-emerald-500" />
                  <span className="text-muted-foreground">MariaDB:</span>
                  <span className="font-medium">{budget.mariadbBudgetMb} MB</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-500" />
                  <span className="text-muted-foreground">Redis:</span>
                  <span className="font-medium">{budget.redisBudgetMb} MB</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-sky-400/70" />
                  <span className="text-muted-foreground">Headroom:</span>
                  <span className="font-medium">{budget.headroomMb} MB</span>
                </div>
              </div>

              {budget.notes && budget.notes.length > 0 ? (
                <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                  {budget.notes.map((note, idx) => (
                    <p key={idx} className="flex items-start gap-2">
                      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span>{note}</span>
                    </p>
                  ))}
                </div>
              ) : null}
            </CardBody>
          </Card>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: "all", label: `All (${report.summary.total})` },
                  { id: "recommended", label: `Recommended (${report.summary.recommended})` },
                  { id: "optimal", label: `Optimal (${report.summary.optimal})` },
                  { id: "unsupported", label: `Unsupported (${report.summary.unsupported})` },
                ] as const
              ).map((tab) => (
                <Button
                  key={tab.id}
                  size="sm"
                  variant={filter === tab.id ? "primary" : "secondary"}
                  onClick={() => setFilter(tab.id)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Explicit selection required before applying any change.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {filteredItems.map((item) => {
              const statusMeta = STATUS_BADGE[item.status] ?? STATUS_BADGE.unsupported;
              return (
                <Card key={item.id} className="flex flex-col justify-between">
                  <CardHeader>
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <CategoryIcon category={item.category} />
                        <CardTitle className="truncate">{item.title}</CardTitle>
                      </div>
                      <CardDescription className="capitalize">
                        Category: {item.category}
                      </CardDescription>
                    </div>
                    <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                  </CardHeader>

                  <CardBody className="space-y-3 text-xs">
                    <div>
                      <span className="font-medium text-foreground">Measured evidence: </span>
                      <span className="text-muted-foreground">{item.evidence}</span>
                    </div>
                    <div>
                      <span className="font-medium text-foreground">Recommendation: </span>
                      <span className="text-muted-foreground">{item.recommendation}</span>
                    </div>
                    <div>
                      <span className="font-medium text-foreground">Expected benefit: </span>
                      <span className="text-muted-foreground">{item.expectedBenefit}</span>
                    </div>
                    <div>
                      <span className="font-medium text-foreground">Trade-offs: </span>
                      <span className="text-muted-foreground">{item.tradeOffs}</span>
                    </div>
                    {item.status === "unsupported" && item.unsupportedReason ? (
                      <div className="flex items-start gap-1.5 rounded-md border border-border bg-muted/40 p-2 text-muted-foreground">
                        <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{item.unsupportedReason}</span>
                      </div>
                    ) : null}
                  </CardBody>

                  <CardFooter className="justify-between">
                    <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                      <RotateCcw className="h-3 w-3" />
                      <span>{item.reversible ? "Reversible" : "Irreversible"}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handlePreview(item)}
                        disabled={item.status === "unsupported"}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Preview diff
                      </Button>
                      {item.status === "recommended" ? (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => void handlePreview(item)}
                          loading={applyingId === item.id}
                        >
                          Review &amp; apply
                        </Button>
                      ) : item.status === "optimal" ? (
                        <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Healthy
                        </span>
                      ) : null}
                    </div>
                  </CardFooter>
                </Card>
              );
            })}
          </div>
        </>
      ) : null}

      {previewItem ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="optimization-preview-title"
        >
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
              <div>
                <h2 id="optimization-preview-title" className="text-base font-medium">
                  {previewItem.title}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Dry-run preview — no changes have been applied yet.
                </p>
              </div>
              <Button
                size="icon-sm"
                variant="ghost"
                onClick={() => setPreviewItem(null)}
                aria-label="Close preview"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="space-y-4 overflow-y-auto p-5 text-xs">
              <div className="space-y-1">
                <p className="font-medium text-foreground">Proposed configuration diff</p>
                {previewLoading ? (
                  <Skeleton className="h-32 w-full rounded-lg" />
                ) : (
                  <pre className="overflow-x-auto rounded-lg border border-border bg-muted/60 p-3 font-mono text-[11px] leading-relaxed text-foreground">
                    {previewDiff}
                  </pre>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border p-3">
                  <p className="font-medium text-foreground">Trade-offs</p>
                  <p className="mt-1 text-muted-foreground">{previewItem.tradeOffs}</p>
                </div>
                <div className="rounded-lg border border-border p-3">
                  <p className="font-medium text-foreground">Rollback</p>
                  <p className="mt-1 text-muted-foreground">
                    {previewItem.rollbackHint || (previewItem.reversible ? "Reversible via Configuration History." : "Irreversible change.")}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3.5">
              <Button variant="secondary" size="sm" onClick={() => setPreviewItem(null)}>
                Cancel
              </Button>
              {previewItem.status === "recommended" ? (
                <Button
                  variant="primary"
                  size="sm"
                  loading={applyingId === previewItem.id}
                  onClick={() => void handleApply(previewItem)}
                >
                  Apply optimization
                </Button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
