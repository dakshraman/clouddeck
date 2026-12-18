"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, apiPut } from "@/components/api";
import { relativeTime } from "@/components/format";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Wrench,
} from "lucide-react";

export interface HealthScoreComponent {
  name: string;
  weight: number;
  score: number;
  status: string;
  finding: string;
  resourceHref: string;
  missingData: boolean;
}

export interface RecoveryPolicy {
  service: string;
  enabled: boolean;
  maxRetries: number;
  cooldownSec: number;
  retryCount: number;
  halted: boolean;
  intentionallyStopped?: boolean;
  lastAttemptAt?: string;
  lastResult?: string;
  updatedAt: string;
}

export interface HealthScoreReport {
  score: number;
  grade: string;
  status: string;
  timestamp: string;
  coveragePercent: number;
  missingDataCount: number;
  maintenanceActive: boolean;
  components: HealthScoreComponent[];
  recoveryPolicies: RecoveryPolicy[];
}

function statusVariant(status: string): BadgeVariant {
  const s = status.toLowerCase();
  if (s === "healthy") return "green";
  if (s === "warning" || s === "degraded") return "amber";
  if (s === "critical") return "red";
  return "neutral";
}

function scoreColorClass(score: number): string {
  if (score >= 80) return "text-emerald-700 dark:text-emerald-400";
  if (score >= 55) return "text-amber-700 dark:text-amber-400";
  return "text-red-700 dark:text-red-400";
}

export function HealthScoreCard() {
  const [report, setReport] = useState<HealthScoreReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyService, setBusyService] = useState<string | null>(null);

  const loadReport = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    try {
      const data = await apiFetch<HealthScoreReport>("/api/health-score");
      setReport(data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load health score", {
        id: "health-score-load-error",
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  async function updatePolicy(
    policy: RecoveryPolicy,
    patch: { enabled?: boolean; resetHalt?: boolean },
  ) {
    setBusyService(policy.service);
    try {
      const res = await apiPut<{ policy: RecoveryPolicy; policies: RecoveryPolicy[] }>(
        "/api/health-score",
        {
          service: policy.service,
          enabled: patch.enabled ?? policy.enabled,
          maxRetries: policy.maxRetries,
          cooldownSec: policy.cooldownSec,
          resetHalt: patch.resetHalt ?? false,
        },
      );
      setReport((prev) =>
        prev
          ? {
              ...prev,
              recoveryPolicies: res.policies ?? prev.recoveryPolicies,
            }
          : prev,
      );
      toast.success(
        patch.resetHalt
          ? `Reset recovery halt state for ${policy.service}`
          : `Auto-recovery ${res.policy.enabled ? "enabled" : "disabled"} for ${policy.service}`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update recovery policy");
    } finally {
      setBusyService(null);
    }
  }

  if (loading && !report) {
    return (
      <Card>
        <CardBody className="space-y-3">
          <Skeleton className="h-7 w-48" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </CardBody>
      </Card>
    );
  }

  if (!report) {
    return null;
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3 w-full">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Activity size={16} className="text-brand" aria-hidden="true" />
              Explainable Health Score &amp; Auto-Recovery
            </CardTitle>
            <CardDescription>
              Weighted health assessment across CPU, memory, disk, core services, and SSL certificates.
            </CardDescription>
          </div>

          <div className="flex items-center gap-2">
            {report.maintenanceActive && (
              <Badge variant="amber">
                <Wrench size={12} aria-hidden="true" />
                Maintenance Active
              </Badge>
            )}
            <Badge variant={statusVariant(report.status)}>
              Grade {report.grade} · {report.status}
            </Badge>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void loadReport(true)}
              disabled={refreshing}
              aria-label="Refresh health score"
            >
              <RefreshCw size={13} className={cn(refreshing && "animate-spin")} aria-hidden="true" />
              Refresh
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardBody className="space-y-6">
        {/* Overall score banner */}
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-muted/30 p-4">
          <div className="flex items-baseline gap-3">
            <span className={cn("text-4xl font-semibold tabular-nums", scoreColorClass(report.score))}>
              {report.score}
            </span>
            <span className="text-sm text-muted-foreground">/ 100</span>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <span>
              Data coverage:{" "}
              <strong className="font-medium text-foreground tabular-nums">
                {report.coveragePercent.toFixed(0)}%
              </strong>
              {report.missingDataCount > 0 && ` (${report.missingDataCount} missing)`}
            </span>
            <span>Updated {relativeTime(report.timestamp)}</span>
          </div>
        </div>

        {/* Component breakdown */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            Score Breakdown
          </h3>
          <div className="divide-y divide-border rounded-lg border border-border">
            {(report.components ?? []).map((comp) => (
              <div
                key={comp.name}
                className="flex flex-col gap-2 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{comp.name}</span>
                    <Badge variant="neutral">Weight {comp.weight}%</Badge>
                    <Badge variant={statusVariant(comp.status)}>
                      {comp.missingData ? "missing data" : `${comp.score}/100`}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{comp.finding}</p>
                </div>

                {comp.resourceHref && (
                  <Link
                    href={comp.resourceHref}
                    className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand hover:underline"
                  >
                    Inspect
                    <ArrowUpRight size={12} aria-hidden="true" />
                  </Link>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Opt-in automatic recovery policies */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Opt-In Service Auto-Recovery
            </h3>
            <span className="text-xs text-muted-foreground">
              Suppressed during maintenance windows &amp; intentional stops
            </span>
          </div>
          <div className="divide-y divide-border rounded-lg border border-border">
            {(report.recoveryPolicies ?? []).map((pol) => {
              const isBusy = busyService === pol.service;
              return (
                <div
                  key={pol.service}
                  className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <ShieldCheck
                        size={14}
                        className={pol.enabled ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}
                        aria-hidden="true"
                      />
                      <span className="font-mono text-sm font-medium text-foreground">{pol.service}</span>
                      {pol.halted && (
                        <Badge variant="red">
                          <AlertTriangle size={11} aria-hidden="true" />
                          Halted ({pol.retryCount}/{pol.maxRetries})
                        </Badge>
                      )}
                      {pol.intentionallyStopped && (
                        <Badge variant="neutral">Intentionally Stopped</Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Retries: {pol.retryCount}/{pol.maxRetries} · Cooldown: {pol.cooldownSec}s
                      {pol.lastResult ? ` · Last: ${pol.lastResult}` : ""}
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    {pol.halted && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => void updatePolicy(pol, { resetHalt: true })}
                      >
                        <RotateCcw size={12} aria-hidden="true" />
                        Reset Halt
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={pol.enabled ? "primary" : "secondary"}
                      disabled={isBusy}
                      aria-pressed={pol.enabled}
                      onClick={() => void updatePolicy(pol, { enabled: !pol.enabled })}
                    >
                      {pol.enabled ? "Enabled" : "Disabled"}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </CardBody>
    </Card>
  );
}
