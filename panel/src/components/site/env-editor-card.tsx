"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, apiPost } from "@/components/api";
import { shortDateTime } from "@/components/format";
import { toast } from "@/components/ui/toaster";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import {
  Code2,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Plus,
  RotateCcw,
  Save,
  Table2,
  Trash2,
} from "lucide-react";

export interface EnvEntry {
  key: string;
  value: string;
}

export interface SiteEnvData {
  domain: string;
  path: string;
  exists: boolean;
  raw: string;
  entries: EnvEntry[];
}

export interface SiteEnvRevision {
  id: string;
  timestamp: string;
  sizeBytes: number;
  entryCount: number;
  raw?: string;
}

export interface SiteEnvHistoryResponse {
  revisions: SiteEnvRevision[];
}

export function EnvEditorCard({ domain }: { domain: string }) {
  const base = `/api/sites/${encodeURIComponent(domain)}/env`;

  const [envData, setEnvData] = useState<SiteEnvData | null>(null);
  const [entries, setEntries] = useState<EnvEntry[]>([]);
  const [rawText, setRawText] = useState("");
  const [mode, setMode] = useState<"structured" | "raw">("structured");
  const [revealed, setRevealed] = useState<Record<number, boolean>>({});
  const [reloadServices, setReloadServices] = useState(false);

  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const [showHistory, setShowHistory] = useState(false);
  const [revisions, setRevisions] = useState<SiteEnvRevision[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [rollingBackId, setRollingBackId] = useState<string | null>(null);
  const [previewRevId, setPreviewRevId] = useState<string | null>(null);

  const loadEnv = useCallback(async () => {
    setLoadFailed(false);
    try {
      const data = await apiFetch<SiteEnvData>(base);
      setEnvData(data);
      setEntries(data.entries ?? []);
      setRawText(data.raw ?? "");
    } catch (error) {
      setLoadFailed(true);
      toast.error("Failed to load .env", {
        id: `site-env-${domain}`,
        description: error instanceof Error ? error.message : "Could not fetch environment file",
      });
    }
  }, [base, domain]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const data = await apiFetch<SiteEnvHistoryResponse>(`${base}/history`);
      setRevisions(data.revisions ?? []);
    } catch {
      setRevisions([]);
    } finally {
      setHistoryLoading(false);
    }
  }, [base]);

  useEffect(() => {
    void loadEnv();
  }, [loadEnv]);

  async function onSave() {
    setSaving(true);
    try {
      const payload =
        mode === "raw"
          ? { raw: rawText, reloadServices }
          : {
              entries: entries
                .map((e) => ({ key: e.key.trim(), value: e.value }))
                .filter((e) => e.key !== ""),
              reloadServices,
            };

      const updated = await apiFetch<SiteEnvData>(base, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      setEnvData(updated);
      setEntries(updated.entries ?? []);
      setRawText(updated.raw ?? "");
      toast.success("Environment saved", {
        description: "Snapshot recorded.",
      });
      if (showHistory) {
        void loadHistory();
      }
    } catch (error) {
      toast.error("Failed to save .env", {
        description: error instanceof Error ? error.message : "Could not save environment",
      });
    } finally {
      setSaving(false);
    }
  }

  async function onRollback(revisionId: string) {
    setRollingBackId(revisionId);
    try {
      const updated = await apiPost<SiteEnvData>(`${base}/rollback`, { revisionId });
      setEnvData(updated);
      setEntries(updated.entries ?? []);
      setRawText(updated.raw ?? "");
      toast.success("Environment rolled back", {
        description: `Restored revision ${revisionId}.`,
      });
      void loadHistory();
    } catch (error) {
      toast.error("Failed to rollback .env", {
        description: error instanceof Error ? error.message : "Could not rollback environment",
      });
    } finally {
      setRollingBackId(null);
    }
  }

  function toggleHistory() {
    const next = !showHistory;
    setShowHistory(next);
    if (next) {
      void loadHistory();
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-muted-foreground" />
              Environment &amp; Secrets (.env)
            </CardTitle>
            <CardDescription>
              Edit <span className="font-mono text-foreground">{envData?.path || ".env"}</span>{" "}
              with automatic versioned snapshots (last 20 revisions).
            </CardDescription>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant={mode === "structured" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setMode("structured")}
            >
              <Table2 className="h-3.5 w-3.5" />
              Key/Value
            </Button>
            <Button
              variant={mode === "raw" ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setMode("raw")}
            >
              <Code2 className="h-3.5 w-3.5" />
              Raw
            </Button>
            <Button
              variant={showHistory ? "secondary" : "outline"}
              size="sm"
              onClick={toggleHistory}
            >
              <History className="h-3.5 w-3.5" />
              History
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardBody className="space-y-4">
        {loadFailed && envData === null ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-4 py-3 text-sm text-muted-foreground">
            <span>Unable to load environment file.</span>
            <Button variant="secondary" size="sm" onClick={() => void loadEnv()}>
              Retry
            </Button>
          </div>
        ) : envData === null ? (
          <Skeleton className="h-40 w-full" />
        ) : mode === "structured" ? (
          <div className="space-y-2">
            {entries.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                No environment variables defined yet. Add one below or switch to Raw mode.
              </p>
            ) : (
              <div className="space-y-2">
                {entries.map((entry, idx) => {
                  const isVisible = Boolean(revealed[idx]);
                  return (
                    <div key={idx} className="flex items-center gap-2">
                      <Input
                        aria-label="Key"
                        placeholder="KEY"
                        value={entry.key}
                        onChange={(e) => {
                          const next = [...entries];
                          next[idx] = { ...next[idx], key: e.target.value };
                          setEntries(next);
                        }}
                        className="w-2/5 font-mono text-xs"
                      />
                      <Input
                        aria-label="Value"
                        type={isVisible ? "text" : "password"}
                        placeholder="value"
                        value={entry.value}
                        onChange={(e) => {
                          const next = [...entries];
                          next[idx] = { ...next[idx], value: e.target.value };
                          setEntries(next);
                        }}
                        className="flex-1 font-mono text-xs"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() =>
                          setRevealed((prev) => ({ ...prev, [idx]: !prev[idx] }))
                        }
                        title={isVisible ? "Hide value" : "Reveal value"}
                      >
                        {isVisible ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => setEntries(entries.filter((_, i) => i !== idx))}
                        className="text-destructive hover:text-destructive"
                        title="Remove variable"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setEntries([...entries, { key: "", value: "" }])}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Variable
            </Button>
          </div>
        ) : (
          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={12}
            spellCheck={false}
            placeholder={"# Application secrets\nAPP_ENV=production\nAPP_KEY="}
            className="w-full rounded-lg border border-border bg-background p-3 font-mono text-xs leading-relaxed focus:outline-none focus:ring-2 focus:ring-ring"
          />
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={reloadServices}
              onChange={(e) => setReloadServices(e.target.checked)}
              className="h-4 w-4 rounded border-border"
            />
            Restart active site workers after saving
          </label>
          <Button onClick={() => void onSave()} disabled={saving || envData === null} size="sm">
            {saving ? <Spinner className="h-3.5 w-3.5" /> : <Save className="h-3.5 w-3.5" />}
            Save .env
          </Button>
        </div>

        {showHistory && (
          <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Revision History
              </span>
              {historyLoading && <Spinner className="h-3.5 w-3.5" />}
            </div>

            {revisions && revisions.length === 0 ? (
              <p className="py-3 text-center text-xs text-muted-foreground">
                No snapshots recorded yet.
              </p>
            ) : (
              <div className="divide-y divide-border">
                {(revisions ?? []).map((rev) => (
                  <div key={rev.id} className="space-y-2 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-medium">{shortDateTime(rev.timestamp)}</span>
                        <Badge variant="neutral">{rev.entryCount} vars</Badge>
                        <span className="text-muted-foreground">{rev.sizeBytes} B</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setPreviewRevId(previewRevId === rev.id ? null : rev.id)
                          }
                        >
                          {previewRevId === rev.id ? "Hide" : "Preview"}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={rollingBackId !== null}
                          onClick={() => void onRollback(rev.id)}
                        >
                          {rollingBackId === rev.id ? (
                            <Spinner className="h-3 w-3" />
                          ) : (
                            <RotateCcw className="h-3 w-3" />
                          )}
                          Rollback
                        </Button>
                      </div>
                    </div>
                    {previewRevId === rev.id && rev.raw !== undefined && (
                      <pre className="max-h-40 overflow-auto rounded border border-border bg-background p-2 font-mono text-[11px]">
                        {rev.raw}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardBody>
    </Card>
  );
}
