"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { SpamConfig, SpamStatusResponse } from "@/lib/types";
import { apiFetch, apiPost } from "@/components/api";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Filter, ShieldAlert, ShieldCheck } from "lucide-react";

const DEFAULT_CONFIG: SpamConfig = {
  enabled: true,
  tagScore: 5.0,
  rejectScore: 15.0,
  greylisting: true,
  autoLearn: true,
};

function normalizeSpamConfig(raw?: Partial<SpamConfig> & Record<string, unknown>): SpamConfig {
  const tagRaw = raw?.tagScore ?? raw?.spamScoreThreshold;
  const rejectRaw = raw?.rejectScore ?? raw?.rejectScoreThreshold;
  const greylistRaw = raw?.greylisting ?? raw?.greylistingEnabled;
  const tagScore = typeof tagRaw === "number" && Number.isFinite(tagRaw) ? tagRaw : DEFAULT_CONFIG.tagScore;
  const rejectScore =
    typeof rejectRaw === "number" && Number.isFinite(rejectRaw) ? rejectRaw : DEFAULT_CONFIG.rejectScore;

  return {
    enabled: typeof raw?.enabled === "boolean" ? raw.enabled : DEFAULT_CONFIG.enabled,
    tagScore,
    rejectScore,
    greylisting: typeof greylistRaw === "boolean" ? greylistRaw : DEFAULT_CONFIG.greylisting,
    autoLearn: typeof raw?.autoLearn === "boolean" ? raw.autoLearn : DEFAULT_CONFIG.autoLearn,
    whitelistDomains: Array.isArray(raw?.whitelistDomains) ? (raw.whitelistDomains as string[]) : [],
    blacklistDomains: Array.isArray(raw?.blacklistDomains) ? (raw.blacklistDomains as string[]) : [],
  };
}

export function SpamCard() {
  const [config, setConfig] = useState<SpamConfig>(DEFAULT_CONFIG);
  const [engine, setEngine] = useState<string>("rspamd");
  const [running, setRunning] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch<SpamStatusResponse>("/api/mail/spam/status");
      setConfig(normalizeSpamConfig(res.config as Partial<SpamConfig> & Record<string, unknown>));
      setEngine(res.engine || "rspamd");
      setRunning(res.running ?? true);
    } catch {
      setConfig(DEFAULT_CONFIG);
      setEngine("rspamd");
      setRunning(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiPost("/api/mail/spam/config", config);
      setNotice("Anti-spam thresholds and protection rules saved");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update anti-spam settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="border-border">
      <CardHeader>
        <div className="flex items-center gap-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500">
            <ShieldCheck size={18} aria-hidden="true" />
          </div>
          <div>
            <CardTitle className="flex items-center gap-2">
              Spam filtering
              <Badge variant={config.enabled && running ? "green" : "neutral"} className="text-xs">
                {config.enabled && running ? `${engine || "Rspamd"} Active` : "Inactive"}
              </Badge>
            </CardTitle>
            <CardDescription>
              Heuristic, statistical, and DNSBL spam analysis with automated quarantine and greylisting
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardBody className="grid gap-5">
        {notice && (
          <Alert variant="success">
            <div className="flex items-center justify-between w-full">
              <span>{notice}</span>
              <button
                type="button"
                className="text-xs font-medium underline ml-2 cursor-pointer"
                onClick={() => setNotice(null)}
              >
                Dismiss
              </button>
            </div>
          </Alert>
        )}

        {error && <Alert variant="error">{error}</Alert>}

        {loading ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : (
          <form onSubmit={handleSave} className="grid gap-5">
            {/* Toggle Switch */}
            <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/20 p-4">
              <div className="space-y-0.5">
                <span className="text-sm font-medium text-foreground">Anti-spam engine</span>
                <p className="text-xs text-muted-foreground">
                  Score incoming messages using SPF, DKIM, DMARC, and Rspamd statistical filters.
                </p>
              </div>
              <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={config.enabled}
                  onChange={(e) => setConfig((prev) => ({ ...prev, enabled: e.target.checked }))}
                  className="h-4 w-4 rounded border-border text-brand focus:ring-brand"
                />
                Enabled
              </label>
            </div>

            {/* Threshold Sliders */}
            <div className="grid gap-4 sm:grid-cols-2">
              {/* Spam Threshold */}
              <div className="rounded-lg border border-border/80 bg-card p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
                    <Filter size={14} className="text-amber-500" /> Mark as spam score
                  </span>
                  <span className="font-mono tabular-nums text-xs font-medium text-amber-500">
                    {config.tagScore.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min="2"
                  max="12"
                  step="0.5"
                  value={config.tagScore}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      tagScore: Number.parseFloat(e.target.value),
                    }))
                  }
                  disabled={!config.enabled}
                  className="w-full accent-amber-500 cursor-pointer"
                />
                <p className="text-[11px] text-muted-foreground">
                  Messages scoring above {config.tagScore.toFixed(1)} are flagged with [SPAM] and delivered to Junk.
                </p>
              </div>

              {/* Reject Threshold */}
              <div className="rounded-lg border border-border/80 bg-card p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
                    <ShieldAlert size={14} className="text-red-500" /> Outright reject score
                  </span>
                  <span className="font-mono tabular-nums text-xs font-medium text-red-500">
                    {config.rejectScore.toFixed(1)}
                  </span>
                </div>
                <input
                  type="range"
                  min="10"
                  max="25"
                  step="0.5"
                  value={config.rejectScore}
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      rejectScore: Number.parseFloat(e.target.value),
                    }))
                  }
                  disabled={!config.enabled}
                  className="w-full accent-red-500 cursor-pointer"
                />
                <p className="text-[11px] text-muted-foreground">
                  Messages scoring above {config.rejectScore.toFixed(1)} are rejected at SMTP level with a 550 error.
                </p>
              </div>
            </div>

            {/* Greylisting Toggle */}
            <div className="flex items-center justify-between rounded-lg border border-border/80 bg-muted/10 p-4">
              <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={config.greylisting}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, greylisting: e.target.checked }))
                  }
                  disabled={!config.enabled}
                  className="h-4 w-4 rounded border-border text-brand focus:ring-brand"
                />
                Enable greylisting (temporarily defers first-time unknown senders to filter automated spam bots)
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <Button type="submit" variant="primary" loading={saving} disabled={!config.enabled}>
                Save rules
              </Button>
            </div>
          </form>
        )}
      </CardBody>
    </Card>
  );
}
