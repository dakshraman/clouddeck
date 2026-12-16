"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiDelete, apiFetch, apiPost } from "@/components/api";
import { toast } from "@/components/ui/toaster";
import { Badge, type BadgeVariant } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Cpu,
  FileText,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Square,
  Trash2,
} from "lucide-react";

export interface SiteWorker {
  name: string;
  unitName: string;
  command: string;
  numProcs: number;
  directory: string;
  user: string;
  autoRestart: boolean;
  status: "active" | "inactive" | "failed" | string;
  pid: number;
  memoryBytes: number;
}

export interface SiteWorkersResponse {
  workers: SiteWorker[];
}

export interface SiteWorkerResponse {
  worker: SiteWorker;
}

export interface SiteWorkerLogsResponse {
  lines: string[];
}

function statusVariant(status: string): BadgeVariant {
  switch (status) {
    case "active":
      return "green";
    case "failed":
      return "red";
    default:
      return "neutral";
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function WorkersCard({ domain }: { domain: string }) {
  const base = `/api/sites/${encodeURIComponent(domain)}/workers`;

  const [workers, setWorkers] = useState<SiteWorker[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [numProcs, setNumProcs] = useState("1");
  const [directory, setDirectory] = useState("");
  const [user, setUser] = useState("");
  const [autoRestart, setAutoRestart] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const [logsWorker, setLogsWorker] = useState<string | null>(null);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const data = await apiFetch<SiteWorkersResponse>(base);
      setWorkers(data.workers ?? []);
    } catch (error) {
      setLoadFailed(true);
      toast.error("Failed to load workers", {
        id: `site-workers-${domain}`,
        description: error instanceof Error ? error.message : "Could not fetch workers",
      });
    }
  }, [base, domain]);

  useEffect(() => {
    void load();
  }, [load]);

  async function onCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !command.trim()) {
      toast.error("Missing required fields", {
        description: "Worker name and command are required.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const procs = Math.max(1, parseInt(numProcs, 10) || 1);
      await apiPost<SiteWorkerResponse>(base, {
        name: name.trim(),
        command: command.trim(),
        numProcs: procs,
        directory: directory.trim(),
        user: user.trim(),
        autoRestart,
      });
      toast.success("Worker created", { description: name.trim() });
      setName("");
      setCommand("");
      setNumProcs("1");
      setDirectory("");
      setUser("");
      await load();
    } catch (error) {
      toast.error("Failed to create worker", {
        description: error instanceof Error ? error.message : "Could not create worker",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function onAction(workerName: string, action: "start" | "stop" | "restart") {
    setPendingKey(`${workerName}:${action}`);
    try {
      await apiPost<SiteWorkerResponse>(
        `${base}/${encodeURIComponent(workerName)}/${action}`,
        {},
      );
      toast.success(`Worker ${action}ed`, { description: workerName });
      await load();
    } catch (error) {
      toast.error(`Failed to ${action} ${workerName}`, {
        description: error instanceof Error ? error.message : `Could not ${action} worker`,
      });
    } finally {
      setPendingKey(null);
    }
  }

  async function onDelete(workerName: string) {
    setPendingKey(`${workerName}:delete`);
    try {
      await apiDelete(`${base}/${encodeURIComponent(workerName)}`);
      if (logsWorker === workerName) {
        setLogsWorker(null);
        setLogLines([]);
      }
      toast.success("Worker deleted", { description: workerName });
      await load();
    } catch (error) {
      toast.error(`Failed to delete ${workerName}`, {
        description: error instanceof Error ? error.message : "Could not delete worker",
      });
    } finally {
      setPendingKey(null);
    }
  }

  async function onViewLogs(workerName: string) {
    if (logsWorker === workerName && !logsLoading) {
      setLogsWorker(null);
      return;
    }
    setLogsWorker(workerName);
    setLogsLoading(true);
    try {
      const data = await apiFetch<SiteWorkerLogsResponse>(
        `${base}/${encodeURIComponent(workerName)}/logs?lines=100`,
      );
      setLogLines(data.lines ?? []);
    } catch (error) {
      setLogLines([
        error instanceof Error ? `Error loading logs: ${error.message}` : "Failed to load logs",
      ]);
    } finally {
      setLogsLoading(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-muted-foreground" />
              Background Workers &amp; Queue Daemons
            </CardTitle>
            <CardDescription>
              Manage persistent systemd worker processes (e.g. Laravel Horizon, BullMQ, Celery) for{" "}
              <span className="font-mono text-foreground">{domain}</span>.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </CardHeader>

      <CardBody className="space-y-5">
        {loadFailed && workers === null ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
            <span>Unable to load workers.</span>
            <Button variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        ) : workers === null ? (
          <div className="space-y-2">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : workers.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
            No background workers configured for this site yet.
          </p>
        ) : (
          <div className="divide-y divide-border rounded-lg border border-border">
            {workers.map((w) => {
              const isBusy = pendingKey?.startsWith(`${w.name}:`) ?? false;
              return (
                <div key={w.name} className="space-y-2 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold">{w.name}</span>
                      <Badge variant={statusVariant(w.status)}>{w.status}</Badge>
                      {w.numProcs > 1 && <Badge variant="indigo">{w.numProcs} procs</Badge>}
                      {w.pid > 0 && (
                        <span className="font-mono text-xs text-muted-foreground">
                          PID {w.pid}
                        </span>
                      )}
                      {w.memoryBytes > 0 && (
                        <span className="font-mono text-xs text-muted-foreground">
                          {formatBytes(w.memoryBytes)}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {w.status === "active" ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void onAction(w.name, "stop")}
                        >
                          <Square className="h-3.5 w-3.5" />
                          Stop
                        </Button>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => void onAction(w.name, "start")}
                        >
                          <Play className="h-3.5 w-3.5" />
                          Start
                        </Button>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void onAction(w.name, "restart")}
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                        Restart
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void onViewLogs(w.name)}
                      >
                        <FileText className="h-3.5 w-3.5" />
                        Logs
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => void onDelete(w.name)}
                        className="text-destructive hover:text-destructive"
                      >
                        {pendingKey === `${w.name}:delete` ? (
                          <Spinner className="h-3.5 w-3.5" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="font-mono text-foreground/90">{w.command}</span>
                    <span>Dir: {w.directory || "site root"}</span>
                    {w.user && <span>User: {w.user}</span>}
                    <span>Auto-restart: {w.autoRestart ? "yes" : "no"}</span>
                  </div>

                  {logsWorker === w.name && (
                    <div className="mt-2 rounded-md border border-border bg-muted/40 p-3">
                      <div className="mb-1.5 flex items-center justify-between text-xs text-muted-foreground">
                        <span className="font-mono">{w.unitName} logs</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => void onViewLogs(w.name)}
                          disabled={logsLoading}
                        >
                          {logsLoading ? <Spinner className="h-3 w-3" /> : "Close"}
                        </Button>
                      </div>
                      <pre className="max-h-56 overflow-auto font-mono text-[11px] leading-relaxed text-foreground">
                        {logsLoading
                          ? "Loading logs..."
                          : logLines.length > 0
                            ? logLines.join("\n")
                            : "No log output."}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <form onSubmit={(e) => void onCreate(e)} className="space-y-3 rounded-lg border border-border bg-muted/20 p-4">
          <div className="text-sm font-medium">Add background worker</div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="worker-name">Worker Name</Label>
              <Input
                id="worker-name"
                placeholder="queue-default"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="worker-procs">Processes</Label>
              <Input
                id="worker-procs"
                type="number"
                min={1}
                max={32}
                value={numProcs}
                onChange={(e) => setNumProcs(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="worker-cmd">Command</Label>
            <Input
              id="worker-cmd"
              placeholder="php artisan queue:work --sleep=3 --tries=3"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="worker-dir">Working Directory (optional)</Label>
              <Input
                id="worker-dir"
                placeholder="Defaults to site webroot"
                value={directory}
                onChange={(e) => setDirectory(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="worker-user">Run As User (optional)</Label>
              <Input
                id="worker-user"
                placeholder="Defaults to web user"
                value={user}
                onChange={(e) => setUser(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={autoRestart}
                onChange={(e) => setAutoRestart(e.target.checked)}
                className="h-4 w-4 rounded border-border"
              />
              Auto-restart on failure
            </label>
            <Button type="submit" size="sm" disabled={submitting}>
              {submitting ? <Spinner className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              Create Worker
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}
