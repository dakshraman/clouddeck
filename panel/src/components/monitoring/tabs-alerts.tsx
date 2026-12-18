"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  AlertChannelConfig,
  AlertCheckResponse,
  AlertsConfig,
  AlertTestResponse,
} from "@/lib/types";
import { apiFetch, apiPost } from "@/components/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import { Activity, Bell, CheckCircle2, Send } from "lucide-react";

const DEFAULT_CHANNEL: AlertChannelConfig = {
  enabled: false,
  webhookUrl: "",
  botToken: "",
  chatId: "",
};

const DEFAULT_CONFIG: AlertsConfig = {
  telegram: { ...DEFAULT_CHANNEL },
  discord: { ...DEFAULT_CHANNEL },
  slack: { ...DEFAULT_CHANNEL },
  genericWebhook: { ...DEFAULT_CHANNEL },
  thresholds: {
    cpuPercent: 90,
    ramPercent: 90,
    diskPercent: 85,
    serviceDown: true,
    cooldownMinutes: 15,
  },
};

export function TabsAlerts() {
  const [config, setConfig] = useState<AlertsConfig>(DEFAULT_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<AlertCheckResponse | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<AlertsConfig>("/api/alerts/config");
      setConfig({
        telegram: { ...DEFAULT_CHANNEL, ...data.telegram },
        discord: { ...DEFAULT_CHANNEL, ...data.discord },
        slack: { ...DEFAULT_CHANNEL, ...data.slack },
        genericWebhook: { ...DEFAULT_CHANNEL, ...data.genericWebhook },
        thresholds: { ...DEFAULT_CONFIG.thresholds, ...data.thresholds },
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to load alert configuration");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const updated = await apiFetch<AlertsConfig>("/api/alerts/config", {
        method: "PUT",
        body: JSON.stringify(config),
      });
      setConfig({
        telegram: { ...DEFAULT_CHANNEL, ...updated.telegram },
        discord: { ...DEFAULT_CHANNEL, ...updated.discord },
        slack: { ...DEFAULT_CHANNEL, ...updated.slack },
        genericWebhook: { ...DEFAULT_CHANNEL, ...updated.genericWebhook },
        thresholds: { ...DEFAULT_CONFIG.thresholds, ...updated.thresholds },
      });
      toast.success("Alert settings saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save alert settings");
    } finally {
      setSaving(false);
    }
  }

  async function onTest() {
    setTesting(true);
    try {
      const res = await apiPost<AlertTestResponse>("/api/alerts/test", {});
      if (res.success) {
        toast.success(res.message || "Test alert dispatched");
      } else {
        toast.warning(res.message || "Test alert completed with warnings");
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to send test alert");
    } finally {
      setTesting(false);
    }
  }

  async function onRunCheck() {
    setChecking(true);
    try {
      const res = await apiPost<AlertCheckResponse>("/api/alerts/check", {});
      setCheckResult(res);
      if (res.healthy) {
        toast.success("All alert checks passed");
      } else {
        toast.warning(`${res.findings.length} alert finding${res.findings.length === 1 ? "" : "s"} detected`);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to run alert check");
    } finally {
      setChecking(false);
    }
  }

  if (loading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-44" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void onSave(e)} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium text-foreground">Alerting &amp; notifications</h2>
          <p className="text-xs text-muted-foreground">
            Configure resource thresholds and webhook channels for proactive incident alerts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={checking}
            disabled={saving || testing}
            onClick={() => void onRunCheck()}
          >
            <Activity size={13} aria-hidden="true" />
            Run check
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={testing}
            disabled={saving || checking}
            onClick={() => void onTest()}
          >
            <Send size={13} aria-hidden="true" />
            Send test
          </Button>
          <Button type="submit" variant="primary" size="sm" loading={saving} disabled={testing || checking}>
            Save changes
          </Button>
        </div>
      </div>

      {checkResult ? (
        <Card>
          <CardHeader className="pb-3">
            <div>
              <div className="flex items-center gap-2">
                <CardTitle>Latest alert check</CardTitle>
                <Badge variant={checkResult.healthy ? "green" : "amber"}>
                  {checkResult.healthy
                    ? "Healthy"
                    : `${checkResult.findings.length} finding${checkResult.findings.length === 1 ? "" : "s"}`}
                </Badge>
              </div>
              <CardDescription className="tabular-nums">
                Disk {checkResult.diskPercent.toFixed(1)}% · Memory {checkResult.memoryPercent.toFixed(1)}% · Swap{" "}
                {checkResult.swapPercent.toFixed(1)}% · Checked{" "}
                {new Date(checkResult.checkedAt).toLocaleTimeString()}
              </CardDescription>
            </div>
            {checkResult.alertsDispatched > 0 ? (
              <Badge variant="neutral">
                {checkResult.alertsDispatched} dispatched
              </Badge>
            ) : null}
          </CardHeader>
          <CardBody className="border-t border-border pt-4">
            {checkResult.findings.length === 0 ? (
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <CheckCircle2 size={14} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <span>All disk, memory, swap, core service, and SSL certificate checks passed.</span>
              </div>
            ) : (
              <ul className="space-y-2">
                {checkResult.findings.map((finding) => (
                  <li
                    key={finding.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={finding.severity === "critical" ? "red" : "amber"}>
                        {finding.severity}
                      </Badge>
                      <span className="font-medium text-foreground">{finding.title}</span>
                      <span className="text-muted-foreground">{finding.message}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {finding.alertSent ? <Badge variant="neutral">Alert sent</Badge> : null}
                      {finding.cooldown ? <Badge variant="neutral">In cooldown</Badge> : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-3">
          <div>
            <CardTitle>Alert thresholds</CardTitle>
            <CardDescription>Trigger notifications when sustained host metrics exceed these limits.</CardDescription>
          </div>
        </CardHeader>
        <CardBody className="border-t border-border pt-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-1.5">
              <Label htmlFor="alert-cpu-threshold">CPU threshold (%)</Label>
              <Input
                id="alert-cpu-threshold"
                type="number"
                min={1}
                max={100}
                className="tabular-nums"
                value={config.thresholds.cpuPercent}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    thresholds: { ...prev.thresholds, cpuPercent: Number(e.target.value) || 0 },
                  }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alert-ram-threshold">Memory threshold (%)</Label>
              <Input
                id="alert-ram-threshold"
                type="number"
                min={1}
                max={100}
                className="tabular-nums"
                value={config.thresholds.ramPercent}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    thresholds: { ...prev.thresholds, ramPercent: Number(e.target.value) || 0 },
                  }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alert-disk-threshold">Disk threshold (%)</Label>
              <Input
                id="alert-disk-threshold"
                type="number"
                min={1}
                max={100}
                className="tabular-nums"
                value={config.thresholds.diskPercent}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    thresholds: { ...prev.thresholds, diskPercent: Number(e.target.value) || 0 },
                  }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="alert-cooldown">Cooldown (minutes)</Label>
              <Input
                id="alert-cooldown"
                type="number"
                min={1}
                max={1440}
                className="tabular-nums"
                value={config.thresholds.cooldownMinutes}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    thresholds: { ...prev.thresholds, cooldownMinutes: Number(e.target.value) || 1 },
                  }))
                }
              />
            </div>
          </div>

          <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-xs text-foreground">
            <input
              type="checkbox"
              checked={config.thresholds.serviceDown}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  thresholds: { ...prev.thresholds, serviceDown: e.target.checked },
                }))
              }
              className="size-4 rounded border-border accent-primary"
            />
            <span>Notify immediately when a managed service goes down</span>
          </label>
        </CardBody>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Bell size={14} className="text-muted-foreground" aria-hidden="true" />
              <CardTitle>Telegram</CardTitle>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={config.telegram.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    telegram: { ...prev.telegram, enabled: e.target.checked },
                  }))
                }
                className="size-4 rounded border-border accent-primary"
              />
              <span>Enabled</span>
            </label>
          </CardHeader>
          <CardBody className="space-y-3 border-t border-border pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="telegram-bot-token">Bot token</Label>
              <Input
                id="telegram-bot-token"
                type="password"
                placeholder="123456:ABC-DEF…"
                value={config.telegram.botToken ?? ""}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    telegram: { ...prev.telegram, botToken: e.target.value },
                  }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="telegram-chat-id">Chat ID</Label>
              <Input
                id="telegram-chat-id"
                placeholder="-1001234567890"
                value={config.telegram.chatId ?? ""}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    telegram: { ...prev.telegram, chatId: e.target.value },
                  }))
                }
              />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Bell size={14} className="text-muted-foreground" aria-hidden="true" />
              <CardTitle>Discord</CardTitle>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={config.discord.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    discord: { ...prev.discord, enabled: e.target.checked },
                  }))
                }
                className="size-4 rounded border-border accent-primary"
              />
              <span>Enabled</span>
            </label>
          </CardHeader>
          <CardBody className="space-y-3 border-t border-border pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="discord-webhook">Webhook URL</Label>
              <Input
                id="discord-webhook"
                type="url"
                placeholder="https://discord.com/api/webhooks/…"
                value={config.discord.webhookUrl ?? ""}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    discord: { ...prev.discord, webhookUrl: e.target.value },
                  }))
                }
              />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Bell size={14} className="text-muted-foreground" aria-hidden="true" />
              <CardTitle>Slack</CardTitle>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={config.slack.enabled}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    slack: { ...prev.slack, enabled: e.target.checked },
                  }))
                }
                className="size-4 rounded border-border accent-primary"
              />
              <span>Enabled</span>
            </label>
          </CardHeader>
          <CardBody className="space-y-3 border-t border-border pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="slack-webhook">Webhook URL</Label>
              <Input
                id="slack-webhook"
                type="url"
                placeholder="https://hooks.slack.com/services/…"
                value={config.slack.webhookUrl ?? ""}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    slack: { ...prev.slack, webhookUrl: e.target.value },
                  }))
                }
              />
            </div>
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <Bell size={14} className="text-muted-foreground" aria-hidden="true" />
              <CardTitle>Generic webhook</CardTitle>
            </div>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={config.genericWebhook?.enabled ?? false}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    genericWebhook: {
                      ...prev.genericWebhook,
                      enabled: e.target.checked,
                    },
                  }))
                }
                className="size-4 rounded border-border accent-primary"
              />
              <span>Enabled</span>
            </label>
          </CardHeader>
          <CardBody className="space-y-3 border-t border-border pt-4">
            <div className="space-y-1.5">
              <Label htmlFor="generic-webhook">Webhook URL</Label>
              <Input
                id="generic-webhook"
                type="url"
                placeholder="https://example.com/alerts/webhook"
                value={config.genericWebhook?.webhookUrl ?? ""}
                onChange={(e) =>
                  setConfig((prev) => ({
                    ...prev,
                    genericWebhook: {
                      enabled: prev.genericWebhook?.enabled ?? false,
                      ...prev.genericWebhook,
                      webhookUrl: e.target.value,
                    },
                  }))
                }
              />
            </div>
          </CardBody>
        </Card>
      </div>
    </form>
  );
}
