"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiDelete, apiFetch, apiPost } from "@/components/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import {
  AlertTriangle,
  BellOff,
  Clock,
  History,
  RotateCcw,
  ShieldAlert,
  Wrench,
  XCircle,
} from "lucide-react";

export interface MaintenanceWindow {
  id: string;
  scope: string;
  reason: string;
  startedAt: string;
  expiresAt: string;
  active: boolean;
  suppressAlerts: boolean;
  createdBy?: string;
  cancelledAt?: string;
}

export interface ConfigRevision {
  id: string;
  timestamp: string;
  actor: string;
  resource: string;
  summary: string;
  redactedDiff: string;
  snapshotPath?: string;
  outcome: string;
  rolledBack: boolean;
  rolledBackAt?: string;
  rollbackRevId?: string;
}

interface MaintenanceListResponse {
  windows: MaintenanceWindow[];
  activeCount: number;
}

interface ConfigHistoryResponse {
  revisions: ConfigRevision[];
}

interface RollbackPreviewResponse {
  revision: ConfigRevision;
  canRollback: boolean;
  hasConflict: boolean;
  conflictReason?: string;
  conflictingRevisions?: ConfigRevision[];
  snapshotAvailable: boolean;
}

function formatTimestamp(ts: string): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return ts;
  return date.toLocaleString();
}

export function MaintenanceCard() {
  const [windows, setWindows] = useState<MaintenanceWindow[]>([]);
  const [revisions, setRevisions] = useState<ConfigRevision[]>([]);
  const [loading, setLoading] = useState(true);

  const [scope, setScope] = useState("all");
  const [reason, setReason] = useState("");
  const [durationMinutes, setDurationMinutes] = useState("30");
  const [suppressAlerts, setSuppressAlerts] = useState(true);
  const [starting, setStarting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<RollbackPreviewResponse | null>(null);
  const [previewingId, setPreviewingId] = useState<string | null>(null);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [maintRes, histRes] = await Promise.all([
        apiFetch<MaintenanceListResponse>("/api/maintenance"),
        apiFetch<ConfigHistoryResponse>("/api/config-history?limit=25"),
      ]);
      setWindows(maintRes.windows ?? []);
      setRevisions(histRes.revisions ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load maintenance and history");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleStartMaintenance(e: FormEvent) {
    e.preventDefault();
    const mins = Number.parseInt(durationMinutes, 10);
    if (!Number.isFinite(mins) || mins <= 0) {
      toast.error("Duration must be a positive number of minutes.");
      return;
    }

    setStarting(true);
    try {
      await apiPost<MaintenanceWindow>("/api/maintenance", {
        scope: scope.trim() || "all",
        reason: reason.trim() || "Scheduled maintenance",
        durationMinutes: mins,
        suppressAlerts,
      });
      toast.success("Maintenance window started", `Scope: ${scope.trim() || "all"} (${mins}m)`);
      setReason("");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start maintenance window");
    } finally {
      setStarting(false);
    }
  }

  async function handleCancelMaintenance(id: string) {
    setCancellingId(id);
    try {
      await apiDelete(`/api/maintenance?id=${encodeURIComponent(id)}`);
      toast.success("Maintenance window cancelled");
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to cancel maintenance window");
    } finally {
      setCancellingId(null);
    }
  }

  async function handlePreviewRollback(id: string) {
    setPreviewingId(id);
    try {
      const preview = await apiPost<RollbackPreviewResponse>("/api/config-history", {
        id,
        preview: true,
      });
      setPreviewTarget(preview);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to preview rollback");
    } finally {
      setPreviewingId(null);
    }
  }

  async function handleConfirmRollback(id: string) {
    setRollingBackId(id);
    try {
      await apiPost("/api/config-history", { id, preview: false });
      toast.success("Configuration rolled back", `Revision ${id} restored`);
      setPreviewTarget(null);
      await loadData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Rollback failed");
    } finally {
      setRollingBackId(null);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <Wrench className="h-4 w-4 text-muted-foreground" />
              Maintenance Windows
            </CardTitle>
            <CardDescription>
              Start scoped maintenance windows with automatic expiry and optional alert suppression.
            </CardDescription>
          </div>
          <Badge variant={windows.length > 0 ? "amber" : "neutral"}>
            {windows.length} active
          </Badge>
        </CardHeader>
        <CardBody className="space-y-5">
          <form onSubmit={handleStartMaintenance} className="grid gap-4 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="maint-scope">Scope</Label>
              <Input
                id="maint-scope"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                placeholder="all, site:example.com, service:mysql"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="maint-duration">Duration (minutes)</Label>
              <Input
                id="maint-duration"
                type="number"
                min={1}
                max={10080}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="maint-reason">Reason</Label>
              <Input
                id="maint-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Database upgrade, TLS renewal, or kernel patch"
              />
            </div>
            <div className="flex items-center justify-between gap-4 sm:col-span-2 lg:col-span-4">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={suppressAlerts}
                  onChange={(e) => setSuppressAlerts(e.target.checked)}
                  className="h-4 w-4 rounded border-border"
                />
                <BellOff className="h-3.5 w-3.5" />
                Suppress alerts and automatic recovery for this scope
              </label>
              <Button type="submit" size="sm" loading={starting}>
                Start Maintenance
              </Button>
            </div>
          </form>

          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-14 w-full" />
              <Skeleton className="h-14 w-full" />
            </div>
          ) : windows.length === 0 ? (
            <p className="text-xs text-muted-foreground">No active maintenance windows.</p>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {windows.map((w) => (
                <div key={w.id} className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant="amber">{w.scope}</Badge>
                      {w.suppressAlerts && <Badge variant="indigo">Alerts suppressed</Badge>}
                      <span className="text-xs font-medium text-foreground">{w.reason}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        Expires {formatTimestamp(w.expiresAt)}
                      </span>
                      {w.createdBy && <span>By {w.createdBy}</span>}
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    loading={cancellingId === w.id}
                    onClick={() => void handleCancelMaintenance(w.id)}
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Cancel
                  </Button>
                </div>
              ))}
            </div>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <History className="h-4 w-4 text-muted-foreground" />
              Configuration History
            </CardTitle>
            <CardDescription>
              Audit trail of configuration changes with secret-redacted diffs and conflict-checked rollback.
            </CardDescription>
          </div>
          <Badge variant="neutral">{revisions.length} revisions</Badge>
        </CardHeader>
        <CardBody className="space-y-4">
          {previewTarget && (
            <div className="rounded-lg border border-border bg-muted/30 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 text-xs font-medium">
                    {previewTarget.hasConflict || !previewTarget.canRollback ? (
                      <ShieldAlert className="h-4 w-4 text-amber-500" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-brand" />
                    )}
                    <span>Rollback Preview: {previewTarget.revision.resource}</span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {previewTarget.canRollback
                      ? `Safe to restore snapshot from ${formatTimestamp(previewTarget.revision.timestamp)}.`
                      : previewTarget.conflictReason || "Rollback is blocked."}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setPreviewTarget(null)}>
                    Dismiss
                  </Button>
                  {previewTarget.canRollback && (
                    <Button
                      variant="danger"
                      size="sm"
                      loading={rollingBackId === previewTarget.revision.id}
                      onClick={() => void handleConfirmRollback(previewTarget.revision.id)}
                    >
                      Confirm Rollback
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : revisions.length === 0 ? (
            <p className="text-xs text-muted-foreground">No configuration revisions recorded yet.</p>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border">
              {revisions.map((rev) => {
                const isExpanded = expandedDiffId === rev.id;
                return (
                  <div key={rev.id} className="p-3.5 space-y-2">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant={rev.rolledBack ? "neutral" : rev.outcome === "failed" ? "red" : "green"}>
                            {rev.rolledBack ? "rolled back" : rev.outcome}
                          </Badge>
                          <span className="text-xs font-medium text-foreground">{rev.resource}</span>
                          <span className="text-xs text-muted-foreground">— {rev.summary}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {rev.actor} · {formatTimestamp(rev.timestamp)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {rev.redactedDiff && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setExpandedDiffId(isExpanded ? null : rev.id)}
                          >
                            {isExpanded ? "Hide diff" : "View diff"}
                          </Button>
                        )}
                        {!rev.rolledBack && rev.outcome !== "rolled_back" && rev.snapshotPath && (
                          <Button
                            variant="outline"
                            size="sm"
                            loading={previewingId === rev.id}
                            onClick={() => void handlePreviewRollback(rev.id)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Rollback
                          </Button>
                        )}
                      </div>
                    </div>
                    {isExpanded && rev.redactedDiff && (
                      <pre className="overflow-x-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] text-foreground">
                        {rev.redactedDiff}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
