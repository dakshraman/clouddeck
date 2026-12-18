"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiFetch, apiPost } from "@/components/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { toast } from "@/components/ui/toaster";

export interface IncrementalManifest {
  version: number;
  backupId: string;
  chainId: string;
  parentId?: string;
  targetName: string;
  kind: "full" | "incremental";
  createdAt: string;
  archiveFile: string;
  archiveChecksum: string;
  archiveBytes: number;
  durationMs: number;
}

export interface IncrementalChainSummary {
  chainId: string;
  targetName: string;
  totalBytes: number;
  restoreCount: number;
  latestAt: string;
  manifests: IncrementalManifest[];
}

interface RestoreConflict {
  path: string;
  action: "overwrite" | "delete";
}

interface RestoreResult {
  chainId: string;
  backupId: string;
  dryRun: boolean;
  applied: boolean;
  verified: boolean;
  addedCount: number;
  updatedCount: number;
  deletedCount: number;
  restoredFiles: number;
  conflicts?: RestoreConflict[];
  durationMs: number;
}

interface VerifyResult {
  chainId: string;
  valid: boolean;
  checkedCount: number;
  issues?: string[];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function IncrementalBackupCard({ onRefresh }: { onRefresh?: () => void }) {
  const [chains, setChains] = useState<IncrementalChainSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [targetName, setTargetName] = useState("");
  const [sourceDir, setSourceDir] = useState("");
  const [restoreTargetDir, setRestoreTargetDir] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [preview, setPreview] = useState<RestoreResult | null>(null);

  const loadChains = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ chains: IncrementalChainSummary[] }>("/api/backups/incremental");
      setChains(data.chains ?? []);
    } catch (error) {
      toast.error(
        "Failed to load incremental chains",
        error instanceof Error ? error.message : "Could not load incremental backups",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadChains();
  }, [loadChains]);

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!targetName.trim() || !sourceDir.trim()) {
      toast.error("Target name and source directory are required");
      return;
    }
    setBusyAction("create");
    try {
      await apiPost("/api/backups/incremental", {
        action: "create",
        targetName: targetName.trim(),
        sourceDir: sourceDir.trim(),
      });
      toast.success("Incremental backup created");
      await loadChains();
      onRefresh?.();
    } catch (error) {
      toast.error(
        "Incremental backup failed",
        error instanceof Error ? error.message : "Could not create incremental backup",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleVerify(chainId: string) {
    setBusyAction(`verify:${chainId}`);
    try {
      const res = await apiPost<VerifyResult>("/api/backups/incremental", {
        action: "verify",
        chainId,
      });
      toast.success(`Chain ${chainId} verified (${res.checkedCount} restore points)`);
    } catch (error) {
      toast.error(
        "Verification failed",
        error instanceof Error ? error.message : "Chain integrity check failed",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handlePrune(chainId: string, keepLast = 2) {
    setBusyAction(`prune:${chainId}`);
    try {
      await apiPost("/api/backups/incremental", {
        action: "prune",
        chainId,
        keepLast,
      });
      toast.success(`Pruned ${chainId}, keeping last ${keepLast} restore points`);
      await loadChains();
    } catch (error) {
      toast.error(
        "Prune failed",
        error instanceof Error ? error.message : "Could not prune chain",
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRestore(backupId: string, dryRun: boolean) {
    if (!restoreTargetDir.trim()) {
      toast.error("Enter a target directory for restore");
      return;
    }
    setBusyAction(`${dryRun ? "dry" : "apply"}:${backupId}`);
    try {
      const res = await apiPost<RestoreResult>("/api/backups/incremental", {
        action: "restore",
        backupId,
        targetDir: restoreTargetDir.trim(),
        dryRun,
      });
      if (dryRun) {
        setPreview(res);
        toast.success(`Dry-run verified: ${res.restoredFiles} files, ${res.conflicts?.length ?? 0} conflicts`);
      } else {
        setPreview(null);
        toast.success(`Restored ${res.restoredFiles} files from ${backupId}`);
        onRefresh?.();
      }
    } catch (error) {
      toast.error(
        dryRun ? "Dry-run failed" : "Restore failed",
        error instanceof Error ? error.message : "Restore operation failed",
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Incremental Backups &amp; Verified Restore</CardTitle>
        <CardDescription>
          Full baselines with delta increments, SHA-256 chain verification, dry-run conflict previews, and chain-aware pruning.
        </CardDescription>
      </CardHeader>
      <CardBody className="space-y-5">
        <form onSubmit={handleCreate} className="grid grid-cols-1 gap-3 md:grid-cols-3 items-end">
          <div className="space-y-1.5">
            <Label htmlFor="inc-target-name">Target Name</Label>
            <Input
              id="inc-target-name"
              placeholder="example.com"
              value={targetName}
              onChange={(e) => setTargetName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="inc-source-dir">Source Directory</Label>
            <Input
              id="inc-source-dir"
              placeholder="/var/www/example.com"
              value={sourceDir}
              onChange={(e) => setSourceDir(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={busyAction !== null}>
            {busyAction === "create" ? "Creating..." : "Create Incremental"}
          </Button>
        </form>

        <div className="space-y-1.5">
          <Label htmlFor="inc-restore-dir">Restore Target Directory</Label>
          <Input
            id="inc-restore-dir"
            placeholder="/var/www/example.com-restore"
            value={restoreTargetDir}
            onChange={(e) => setRestoreTargetDir(e.target.value)}
          />
        </div>

        {preview ? (
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs space-y-1">
            <div className="font-medium">
              Dry-Run Preview for {preview.backupId}: +{preview.addedCount} added, ~{preview.updatedCount} updated, -{preview.deletedCount} deleted
            </div>
            {preview.conflicts && preview.conflicts.length > 0 ? (
              <div className="text-muted-foreground">
                Conflicts ({preview.conflicts.length}):{" "}
                {preview.conflicts.slice(0, 5).map((c) => `${c.action}:${c.path}`).join(", ")}
                {preview.conflicts.length > 5 ? " ..." : ""}
              </div>
            ) : (
              <div className="text-muted-foreground">No target conflicts detected.</div>
            )}
          </div>
        ) : null}

        {loading ? (
          <div className="text-sm text-muted-foreground">Loading incremental chains...</div>
        ) : chains.length === 0 ? (
          <div className="text-sm text-muted-foreground">No incremental backup chains yet.</div>
        ) : (
          <div className="space-y-4">
            {chains.map((chain) => (
              <div key={chain.chainId} className="rounded-lg border border-border p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{chain.targetName}</span>
                    <Badge variant="neutral">{chain.restoreCount} points</Badge>
                    <span className="text-xs text-muted-foreground">{formatBytes(chain.totalBytes)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyAction !== null}
                      onClick={() => void handleVerify(chain.chainId)}
                    >
                      Verify Chain
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busyAction !== null || chain.restoreCount <= 2}
                      onClick={() => void handlePrune(chain.chainId, 2)}
                    >
                      Prune (Keep 2)
                    </Button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {chain.manifests.map((m) => (
                    <div
                      key={m.backupId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted/20 px-2.5 py-1.5 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <Badge variant={m.kind === "full" ? "indigo" : "green"}>{m.kind}</Badge>
                        <span className="font-mono">{m.backupId}</span>
                        <span className="text-muted-foreground">{formatBytes(m.archiveBytes)}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busyAction !== null}
                          onClick={() => void handleRestore(m.backupId, true)}
                        >
                          Dry-Run
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busyAction !== null}
                          onClick={() => void handleRestore(m.backupId, false)}
                        >
                          Restore
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
