"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Database, Play, RefreshCw, RotateCcw, Square, Trash2, Zap } from "lucide-react";
import { apiFetch, apiPost } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { copyText } from "@/components/mail/copy-button";

interface RedisStatus {
  installed: boolean;
  running: boolean;
  daemonName: string;
  version?: string;
  socketPath?: string;
  port?: number;
  usedMemory?: string;
  peakMemory?: string;
  maxMemory?: string;
  totalKeys: number;
  connectedClients: number;
  uptimeDays: number;
}

interface CachingStatusResponse {
  redis: RedisStatus;
}

export function RedisCard() {
  const [redis, setRedis] = useState<RedisStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [confirmFlush, setConfirmFlush] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<CachingStatusResponse>("/api/caching/status");
      setRedis(res.redis);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Redis status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function onInstall() {
    setInstalling(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiPost<{ success: boolean; status: RedisStatus }>("/api/caching/redis/install", {});
      setRedis(res.status);
      setNotice("Redis server installed and started server-wide on 127.0.0.1:6379.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to install Redis");
    } finally {
      setInstalling(false);
    }
  }

  async function onToggle(action: "start" | "stop" | "restart") {
    setToggling(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiPost<{ success: boolean; status: RedisStatus }>("/api/caching/redis/toggle", { action });
      setRedis(res.status);
      setNotice(`Redis service ${action === "start" ? "started" : action === "stop" ? "stopped" : "restarted"}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to ${action} Redis`);
    } finally {
      setToggling(false);
    }
  }

  async function onFlush() {
    setFlushing(true);
    setConfirmFlush(false);
    setError(null);
    setNotice(null);
    try {
      await apiPost("/api/caching/redis/flush", {});
      setNotice("All Redis keys flushed (FLUSHALL).");
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to flush Redis");
    } finally {
      setFlushing(false);
    }
  }

  function handleCopy(key: string, value: string) {
    void copyText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  }

  const busy = installing || toggling || flushing;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-500/10 text-red-400">
              <Zap size={20} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle>Redis Server (Server-Wide)</CardTitle>
                {loading ? null : redis?.installed ? (
                  redis.running ? (
                    <Badge variant="green">
                      Running {redis.version ? `v${redis.version}` : ""}
                    </Badge>
                  ) : (
                    <Badge variant="amber">Installed · Stopped</Badge>
                  )
                ) : (
                  <Badge variant="neutral">Not Installed</Badge>
                )}
              </div>
              <CardDescription className="mt-1">
                Shared in-memory data store, cache, and queue backend accessible to all sites and apps on this server.
              </CardDescription>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!loading && !redis?.installed ? (
              <Button variant="primary" size="sm" onClick={() => void onInstall()} loading={installing} disabled={busy}>
                Install Redis Server
              </Button>
            ) : null}
            {redis?.installed && !redis.running ? (
              <Button variant="primary" size="sm" onClick={() => void onToggle("start")} loading={toggling} disabled={busy}>
                <Play size={13} />
                Start
              </Button>
            ) : null}
            {redis?.installed && redis.running ? (
              <>
                <Button variant="secondary" size="sm" onClick={() => void onToggle("restart")} loading={toggling} disabled={busy}>
                  <RotateCcw size={13} />
                  Restart
                </Button>
                <Button variant="secondary" size="sm" onClick={() => void onToggle("stop")} loading={toggling} disabled={busy}>
                  <Square size={13} />
                  Stop
                </Button>
              </>
            ) : null}
            <Button variant="outline" size="sm" onClick={() => void loadStatus()} disabled={loading || busy}>
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              Refresh
            </Button>
          </div>
        </CardHeader>

        <CardBody className="grid gap-5">
          {error ? <Alert variant="error">{error}</Alert> : null}
          {notice ? <Alert variant="success">{notice}</Alert> : null}

          {loading ? (
            <div className="grid gap-3 sm:grid-cols-4">
              <Skeleton className="h-20" />
              <Skeleton className="h-20" />
              <Skeleton className="h-20" />
              <Skeleton className="h-20" />
            </div>
          ) : !redis?.installed ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 p-6 text-center grid gap-2">
              <Database size={24} className="mx-auto text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">Redis is not installed on this server</p>
              <p className="text-xs text-muted-foreground max-w-md mx-auto">
                Click <strong>Install Redis Server</strong> above to install and start Redis natively on{" "}
                <code className="font-mono">127.0.0.1:6379</code> for Laravel, WordPress, Node.js, and Python apps.
              </p>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                  <span className="text-xs text-muted-foreground">Memory Used</span>
                  <p className="mt-1 font-mono text-base font-semibold text-foreground">
                    {redis.usedMemory || "0B"}
                  </p>
                  <span className="text-[11px] text-muted-foreground">
                    Peak: {redis.peakMemory || "0B"} · Max: {redis.maxMemory || "Unlimited"}
                  </span>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                  <span className="text-xs text-muted-foreground">Total Keys</span>
                  <p className="mt-1 font-mono text-base font-semibold text-foreground">
                    {redis.totalKeys.toLocaleString()}
                  </p>
                  <span className="text-[11px] text-muted-foreground">Across db0–db15</span>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                  <span className="text-xs text-muted-foreground">Connected Clients</span>
                  <p className="mt-1 font-mono text-base font-semibold text-foreground">
                    {redis.connectedClients}
                  </p>
                  <span className="text-[11px] text-muted-foreground">Uptime: {redis.uptimeDays}d</span>
                </div>
                <div className="rounded-lg border border-border bg-muted/20 p-3.5">
                  <span className="text-xs text-muted-foreground">Endpoint</span>
                  <p className="mt-1 font-mono text-base font-semibold text-foreground">
                    127.0.0.1:{redis.port || 6379}
                  </p>
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {redis.socketPath || "/var/run/redis/redis.sock"}
                  </span>
                </div>
              </div>

              <div className="grid gap-3 rounded-lg border border-border bg-muted/20 p-4 sm:grid-cols-2">
                <div className="grid gap-1">
                  <span className="text-xs font-medium text-muted-foreground">Connection URL</span>
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background/60 px-3 py-1.5 font-mono text-xs text-foreground">
                    <span className="truncate">redis://127.0.0.1:{redis.port || 6379}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy("url", `redis://127.0.0.1:${redis.port || 6379}`)}
                      className="cursor-pointer text-muted-foreground hover:text-foreground shrink-0"
                    >
                      {copiedKey === "url" ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                    </button>
                  </div>
                </div>
                <div className="grid gap-1">
                  <span className="text-xs font-medium text-muted-foreground">App .env Variables</span>
                  <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-background/60 px-3 py-1.5 font-mono text-xs text-foreground">
                    <span className="truncate">REDIS_HOST=127.0.0.1 REDIS_PORT={redis.port || 6379}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy("env", `REDIS_HOST=127.0.0.1\nREDIS_PORT=${redis.port || 6379}`)}
                      className="cursor-pointer text-muted-foreground hover:text-foreground shrink-0"
                    >
                      {copiedKey === "env" ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
                    </button>
                  </div>
                </div>
              </div>

              {redis.running ? (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <span className="text-xs text-muted-foreground">
                    Clear all cached keys across every Redis database on this server.
                  </span>
                  {confirmFlush ? (
                    <div className="flex items-center gap-2">
                      <Button variant="danger" size="sm" onClick={() => void onFlush()} loading={flushing}>
                        Confirm Flush All
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirmFlush(false)}>
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button variant="secondary" size="sm" onClick={() => setConfirmFlush(true)} disabled={busy}>
                      <Trash2 size={13} />
                      Flush All Keys
                    </Button>
                  )}
                </div>
              ) : null}
            </>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
