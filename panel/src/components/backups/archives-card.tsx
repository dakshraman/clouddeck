"use client";

import { useState } from "react";
import type {
  BackupArchive,
  BackupArchiveContentsResponse,
  BackupArchiveEntry,
  BackupRestoreMode,
  Task,
} from "@/lib/types";
import { apiFetch } from "@/components/api";
import { Button, buttonClass } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Spinner } from "@/components/ui/spinner";
import { EmptyState } from "@/components/empty-state";
import { TaskLog } from "@/components/task-log";
import { formatBytes, shortDateTime, titleCase } from "@/components/format";
import { Archive, Download, FileText, Folder, FolderSearch, RotateCcw, Trash2, X } from "lucide-react";

interface ArchivesCardProps {
  backups: BackupArchive[];
  onRefresh: () => void;
}

interface ConfirmAction {
  id: string;
  action: "restore" | "delete";
}

export function ArchivesCard({ backups, onRefresh }: ArchivesCardProps) {
  const [confirming, setConfirming] = useState<ConfirmAction | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [restoreTaskId, setRestoreTaskId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  // Inspect / Selective Restore modal state
  const [inspectingArchive, setInspectingArchive] = useState<BackupArchive | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectEntries, setInspectEntries] = useState<BackupArchiveEntry[]>([]);
  const [restoreMode, setRestoreMode] = useState<BackupRestoreMode>("all");

  function clearRowError(id: string) {
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }

  async function onOpenInspect(archive: BackupArchive) {
    setInspectingArchive(archive);
    setInspectLoading(true);
    setInspectError(null);
    setInspectEntries([]);
    setRestoreMode(archive.kind === "database" ? "database" : "all");
    try {
      const res = await apiFetch<BackupArchiveContentsResponse>(
        `/api/backups/${encodeURIComponent(archive.id)}/contents`,
      );
      setInspectEntries(res.entries ?? []);
    } catch (error) {
      setInspectError(error instanceof Error ? error.message : "Failed to inspect archive");
    } finally {
      setInspectLoading(false);
    }
  }

  async function onRestore(archive: BackupArchive, mode: BackupRestoreMode = "all") {
    setConfirming(null);
    setInspectingArchive(null);
    clearRowError(archive.id);
    setRestoringId(archive.id);
    try {
      const { taskId } = await apiFetch<{ taskId: string }>(
        `/api/backups/${encodeURIComponent(archive.id)}/restore`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode }),
        },
      );
      setRestoreTaskId(taskId);
    } catch (error) {
      setRestoringId(null);
      setRowErrors((prev) => ({
        ...prev,
        [archive.id]: error instanceof Error ? error.message : "Restore failed",
      }));
    }
  }

  function onRestoreTaskDone(task: Task) {
    const rowId = restoringId;
    if (task.status === "failed" && rowId) {
      setRowErrors((prev) => ({ ...prev, [rowId]: task.error ?? "Restore failed" }));
    }
    setRestoringId(null);
    onRefresh();
  }

  async function onDelete(archive: BackupArchive) {
    setConfirming(null);
    clearRowError(archive.id);
    setDeletingId(archive.id);
    try {
      await apiFetch<{ id: string; deleted: boolean }>(
        `/api/backups/${encodeURIComponent(archive.id)}`,
        { method: "DELETE" },
      );
      onRefresh();
    } catch (error) {
      setRowErrors((prev) => ({
        ...prev,
        [archive.id]: error instanceof Error ? error.message : "Delete failed",
      }));
    } finally {
      setDeletingId(null);
    }
  }

  const totalBytes = backups.reduce((sum, entry) => sum + entry.sizeBytes, 0);

  return (
    <Card className={backups.length > 0 ? "overflow-hidden" : undefined}>
      <CardHeader>
        <div>
          <CardTitle>Server archives</CardTitle>
          <CardDescription>Local backup snapshots stored on this node, newest first.</CardDescription>
        </div>
        {backups.length > 0 ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="neutral">{backups.length} {backups.length === 1 ? "archive" : "archives"}</Badge>
            <span className="font-mono">{formatBytes(totalBytes)}</span>
          </div>
        ) : null}
      </CardHeader>

      {backups.length === 0 ? (
        <CardBody>
          <EmptyState
            icon={Archive}
            title="No archives on this server"
            description="Create a backup or upload an existing archive above to store, download, or restore snapshots."
          />
        </CardBody>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th className="px-5 py-3 text-left font-medium">Archive</th>
                <th className="px-5 py-3 text-left font-medium">Kind</th>
                <th className="px-5 py-3 text-left font-medium">Source</th>
                <th className="px-5 py-3 text-right font-medium">Size</th>
                <th className="px-5 py-3 text-left font-medium">Created</th>
                <th className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {backups.map((archive) => {
                const isDeleting = deletingId === archive.id;
                const isRestoring = restoringId === archive.id;
                const busyElsewhere = restoringId !== null && !isRestoring;
                const confirmingAction = confirming?.id === archive.id ? confirming.action : null;
                const rowError = rowErrors[archive.id];
                return (
                  <tr key={archive.id} className="border-t border-border hover:bg-muted/40">
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <span
                          className="block max-w-60 truncate font-mono text-sm text-foreground"
                          title={archive.id}
                        >
                          {archive.id}
                        </span>
                        {archive.id.endsWith(".zip") ? (
                          <Badge variant="green" className="text-[10px] font-medium r">
                            ZIP
                          </Badge>
                        ) : (
                          <Badge variant="neutral" className="text-[10px] r">
                            Legacy
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      <Badge variant={archive.kind === "site" ? "indigo" : "amber"}>
                        {titleCase(archive.kind)}
                      </Badge>
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className="block max-w-48 truncate font-mono text-sm text-muted-foreground"
                        title={archive.source}
                      >
                        {archive.source}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right font-mono text-xs text-muted-foreground">
                      {formatBytes(archive.sizeBytes)}
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">
                      {shortDateTime(archive.createdAt)}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {isDeleting ? (
                          <span className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
                            <Spinner size={14} className="text-muted-foreground" />
                            deleting…
                          </span>
                        ) : isRestoring ? (
                          <span className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
                            <Spinner size={14} className="text-muted-foreground" />
                            restoring…
                          </span>
                        ) : confirmingAction === "restore" ? (
                          <div className="flex items-center gap-1.5 rounded-md border border-border bg-background/80 p-1">
                            <span className="mr-1 text-xs text-muted-foreground">Restore to {archive.source}?</span>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="text-xs font-medium"
                              onClick={() => void onRestore(archive)}
                            >
                              Confirm Restore
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                              Cancel
                            </Button>
                          </div>
                        ) : confirmingAction === "delete" ? (
                          <div className="flex items-center gap-1.5 rounded-md border border-border bg-background/80 p-1">
                            <span className="mr-1 text-xs text-muted-foreground">Delete {archive.id}?</span>
                            <Button
                              variant="danger"
                              size="sm"
                              className="text-xs font-medium"
                              onClick={() => void onDelete(archive)}
                            >
                              Confirm Delete
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => setConfirming(null)}>
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <>
                            {archive.id.endsWith(".zip") ? (
                              <Button
                                variant="ghost"
                                size="sm"
                                disabled={busyElsewhere}
                                onClick={() => void onOpenInspect(archive)}
                                title="Inspect archive contents & selective restore"
                              >
                                <FolderSearch size={14} aria-hidden="true" />
                                Inspect
                              </Button>
                            ) : null}
                            <a
                              href={`/api/backups/${encodeURIComponent(archive.id)}/download`}
                              download={archive.id}
                              className={buttonClass("ghost", "sm")}
                              title="Download to PC"
                            >
                              <Download size={14} aria-hidden="true" />
                              Download
                            </a>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={busyElsewhere}
                              onClick={() => setConfirming({ id: archive.id, action: "restore" })}
                              title="Restore directly on server"
                            >
                              <RotateCcw size={14} aria-hidden="true" />
                              Restore
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-muted-foreground hover:text-red-400"
                              disabled={busyElsewhere}
                              onClick={() => setConfirming({ id: archive.id, action: "delete" })}
                              aria-label={`Delete ${archive.id}`}
                              title="Delete archive from server"
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              Delete
                            </Button>
                          </>
                        )}
                      </div>
                      {rowError ? (
                        <p
                          className="mt-1 max-w-56 truncate text-right text-xs text-red-600 dark:text-red-400"
                          title={rowError}
                        >
                          {rowError}
                        </p>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {restoreTaskId ? (
        <div className="px-5 pb-5 pt-4">
          <TaskLog taskId={restoreTaskId} onComplete={onRestoreTaskDone} />
        </div>
      ) : null}

      {inspectingArchive ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspect-archive-title"
        >
          <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-border bg-card shadow-xl">
            <div className="flex items-center justify-between border-b border-border px-5 py-4">
              <div className="min-w-0">
                <h3 id="inspect-archive-title" className="truncate text-base font-semibold text-foreground">
                  Inspect &amp; Selective Restore
                </h3>
                <p className="truncate font-mono text-xs text-muted-foreground">{inspectingArchive.id}</p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setInspectingArchive(null)}
                aria-label="Close modal"
              >
                <X size={16} />
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              {inspectLoading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                  <Spinner size={16} />
                  Reading archive contents…
                </div>
              ) : inspectError ? (
                <p className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                  {inspectError}
                </p>
              ) : inspectEntries.length === 0 ? (
                <p className="py-6 text-center text-xs text-muted-foreground">Archive is empty.</p>
              ) : (
                <div className="max-h-64 overflow-y-auto rounded-lg border border-border bg-muted/20">
                  <table className="w-full text-xs">
                    <thead className="sticky top-0 bg-muted/80 backdrop-blur">
                      <tr className="text-left text-muted-foreground">
                        <th className="px-3 py-2 font-medium">Path</th>
                        <th className="px-3 py-2 text-right font-medium">Size</th>
                      </tr>
                    </thead>
                    <tbody>
                      {inspectEntries.map((entry) => (
                        <tr key={entry.path} className="border-t border-border/60">
                          <td className="px-3 py-1.5 font-mono text-foreground">
                            <span className="inline-flex items-center gap-1.5">
                              {entry.isDir ? (
                                <Folder size={12} className="shrink-0 text-amber-500" />
                              ) : (
                                <FileText size={12} className="shrink-0 text-muted-foreground" />
                              )}
                              <span className="break-all">{entry.path}</span>
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-right font-mono text-muted-foreground whitespace-nowrap">
                            {entry.isDir ? "—" : formatBytes(entry.size)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-xs font-medium text-foreground">Restore Mode</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(
                    [
                      { value: "all", label: "Full Restore", desc: "Restore all archive contents" },
                      {
                        value: "webroot",
                        label: "Webroot Only",
                        desc: "Restore site files, skip .sql",
                        disabled: inspectingArchive.kind === "database",
                      },
                      { value: "database", label: "Database Only", desc: "Restore .sql dump only" },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={"disabled" in opt && opt.disabled}
                      onClick={() => setRestoreMode(opt.value)}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        restoreMode === opt.value
                          ? "border-brand bg-brand/10 text-foreground"
                          : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                      } disabled:cursor-not-allowed disabled:opacity-40`}
                    >
                      <div className="text-xs font-medium text-foreground">{opt.label}</div>
                      <div className="text-[11px] text-muted-foreground">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border px-5 py-3">
              <Button variant="ghost" size="sm" onClick={() => setInspectingArchive(null)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={inspectLoading}
                onClick={() => void onRestore(inspectingArchive, restoreMode)}
              >
                <RotateCcw size={14} aria-hidden="true" />
                Restore Selected
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </Card>
  );
}
