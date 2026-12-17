"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { apiFetch, apiPost } from "@/components/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toaster";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Network,
  Play,
  RefreshCw,
  Square,
  Terminal,
} from "lucide-react";

export interface TailscaleStatus {
  installed: boolean;
  daemonRunning: boolean;
  connected: boolean;
  backendState: string;
  ipv4?: string;
  ipv6?: string;
  dnsName?: string;
  hostname?: string;
  authUrl?: string;
  funnelEnabled: boolean;
  funnelUrl?: string;
  peers: number;
  userspaceMode: boolean;
  error?: string;
}

export function TailscaleCard() {
  const [status, setStatus] = useState<TailscaleStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [togglingFunnel, setTogglingFunnel] = useState(false);

  const [authKey, setAuthKey] = useState("");
  const [showAuthKey, setShowAuthKey] = useState(false);
  const [hostname, setHostname] = useState("");
  const [enableSSH, setEnableSSH] = useState(true);
  const [copiedField, setCopiedField] = useState<"ipv4" | "dns" | "funnel" | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const data = await apiFetch<TailscaleStatus>("/api/tunnel/tailscale");
      setStatus(data);
      if (data.hostname && !hostname) {
        setHostname(data.hostname);
      }
      toast.dismiss("tailscale-load-error");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load Tailscale status";
      toast.error(msg, { id: "tailscale-load-error" });
    } finally {
      setLoading(false);
    }
  }, [hostname]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function copyValue(value: string, field: "ipv4" | "dns" | "funnel") {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      toast.success("Copied to clipboard");
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2000);
    } catch {
      toast.error("Failed to copy to clipboard");
    }
  }

  async function handleInstall() {
    setInstalling(true);
    try {
      const updated = await apiPost<TailscaleStatus>("/api/tunnel/tailscale", {
        action: "install",
      });
      setStatus(updated);
      toast.success("Tailscale installed");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to install Tailscale";
      toast.error(msg);
    } finally {
      setInstalling(false);
    }
  }

  async function handleUp(e?: FormEvent) {
    if (e) e.preventDefault();
    setConnecting(true);
    try {
      const updated = await apiPost<TailscaleStatus>("/api/tunnel/tailscale", {
        action: "up",
        authKey: authKey.trim(),
        hostname: hostname.trim(),
        enableSSH,
      });
      setStatus(updated);
      if (updated.connected) {
        toast.success("Connected to Tailscale mesh");
      } else if (updated.backendState === "NeedsLogin" && updated.authUrl) {
        toast.success("Open the Tailscale login URL to authorize this device");
      } else {
        toast.success(`Tailscale state: ${updated.backendState}`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to connect Tailscale";
      toast.error(msg);
    } finally {
      setConnecting(false);
    }
  }

  async function handleDown() {
    setDisconnecting(true);
    try {
      const updated = await apiPost<TailscaleStatus>("/api/tunnel/tailscale", {
        action: "down",
      });
      setStatus(updated);
      toast.success("Tailscale disconnected");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to disconnect Tailscale";
      toast.error(msg);
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleToggleFunnel() {
    if (!status?.connected) {
      toast.error("Connect Tailscale before enabling Funnel");
      return;
    }
    const nextEnable = !status.funnelEnabled;
    setTogglingFunnel(true);
    try {
      const updated = await apiPost<TailscaleStatus>("/api/tunnel/tailscale", {
        action: "funnel",
        port: 2083,
        enable: nextEnable,
      });
      setStatus(updated);
      toast.success(nextEnable ? "Tailscale Funnel enabled on :2083" : "Tailscale Funnel disabled");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to update Tailscale Funnel";
      toast.error(msg);
    } finally {
      setTogglingFunnel(false);
    }
  }

  if (loading) {
    return <Skeleton className="h-72 w-full rounded-xl" />;
  }

  const installed = Boolean(status?.installed);
  const connected = Boolean(status?.connected);
  const needsLogin = status?.backendState === "NeedsLogin";

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
            <Network className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <CardTitle>Tailscale Mesh VPN &amp; Funnel</CardTitle>
            <CardDescription>
              Private WireGuard mesh for SSH, databases, and panel access behind NAT/CGNAT, with optional HTTPS Funnel.
            </CardDescription>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!installed ? (
            <Badge variant="neutral">Not Installed</Badge>
          ) : connected ? (
            <Badge variant="green" className="flex items-center gap-1.5">
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
              Connected
            </Badge>
          ) : needsLogin ? (
            <Badge variant="amber">Needs Login</Badge>
          ) : (
            <Badge variant="amber">{status?.daemonRunning ? "Disconnected" : "Stopped"}</Badge>
          )}

          {status?.userspaceMode && (
            <Badge variant="indigo">Userspace Mode</Badge>
          )}

          <Button
            variant="ghost"
            size="sm"
            onClick={() => void loadStatus()}
            title="Refresh Tailscale status"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </div>
      </CardHeader>

      <CardBody className="space-y-6">
        {!installed ? (
          <div className="rounded-lg border border-border bg-card/60 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-foreground">Tailscale is not installed</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Install Tailscale to join your private mesh network and bypass NAT/CGNAT firewalls.
              </p>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={handleInstall}
              disabled={installing}
            >
              {installing ? (
                <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="mr-1.5 h-3.5 w-3.5" />
              )}
              {installing ? "Installing..." : "Install Tailscale"}
            </Button>
          </div>
        ) : (
          <>
            {/* Connection & Mesh Identity Box */}
            <div className="rounded-lg border border-border bg-card/60 p-4 space-y-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium text-foreground">
                      Mesh Daemon ({status?.daemonRunning ? "tailscaled running" : "tailscaled stopped"})
                    </span>
                    {connected && typeof status?.peers === "number" && (
                      <Badge variant="neutral">{status.peers} peers</Badge>
                    )}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {status?.userspaceMode
                      ? "Running without /dev/net/tun using userspace networking (Android/Termux/proot compatible)."
                      : "Using kernel WireGuard TUN interface."}
                  </p>
                </div>
                {connected && (
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={handleDown}
                    disabled={disconnecting}
                  >
                    {disconnecting ? (
                      <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Square className="mr-1.5 h-3.5 w-3.5" />
                    )}
                    {disconnecting ? "Disconnecting..." : "Disconnect"}
                  </Button>
                )}
              </div>

              {needsLogin && status?.authUrl && (
                <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-amber-900 dark:text-amber-300">
                    Interactive authentication required to join your tailnet.
                  </p>
                  <a
                    href={status.authUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700"
                  >
                    Authenticate Device
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                </div>
              )}

              {(status?.ipv4 || status?.dnsName) && (
                <div className="grid gap-3 border-t border-border/50 pt-3 sm:grid-cols-2">
                  {status?.ipv4 && (
                    <div className="flex items-center justify-between rounded-md border border-border bg-background/60 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-[11px] text-muted-foreground">Tailscale IPv4</div>
                        <div className="truncate font-mono text-xs text-foreground">{status.ipv4}</div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void copyValue(status.ipv4!, "ipv4")}
                        title="Copy Tailscale IPv4"
                      >
                        {copiedField === "ipv4" ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                  )}

                  {status?.dnsName && (
                    <div className="flex items-center justify-between rounded-md border border-border bg-background/60 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-[11px] text-muted-foreground">MagicDNS Name</div>
                        <div className="truncate font-mono text-xs text-foreground">{status.dnsName}</div>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => void copyValue(status.dnsName!, "dns")}
                        title="Copy MagicDNS name"
                      >
                        {copiedField === "dns" ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {status?.error && (
                <p className="text-xs text-red-600 dark:text-red-400 border-t border-border/50 pt-2">
                  {status.error}
                </p>
              )}
            </div>

            {/* Tailscale Funnel Toggle */}
            <div className="rounded-lg border border-border bg-card/60 p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-indigo-500" />
                  <span className="text-sm font-medium text-foreground">
                    Tailscale Funnel (:2083)
                  </span>
                  {status?.funnelEnabled && <Badge variant="green">Public HTTPS Active</Badge>}
                </div>
                <p className="text-xs text-muted-foreground">
                  Expose the CloudDeck Panel publicly over HTTPS via Tailscale Funnel without port forwarding.
                </p>
                {status?.funnelEnabled && status?.funnelUrl && (
                  <div className="flex items-center gap-2 pt-1">
                    <a
                      href={status.funnelUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-xs text-brand hover:underline"
                    >
                      {status.funnelUrl}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void copyValue(status.funnelUrl!, "funnel")}
                      title="Copy Funnel URL"
                    >
                      {copiedField === "funnel" ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    </Button>
                  </div>
                )}
              </div>
              <Button
                type="button"
                variant={status?.funnelEnabled ? "secondary" : "primary"}
                size="sm"
                onClick={handleToggleFunnel}
                disabled={togglingFunnel || !connected}
              >
                {togglingFunnel ? (
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Globe className="mr-1.5 h-3.5 w-3.5" />
                )}
                {togglingFunnel
                  ? "Updating..."
                  : status?.funnelEnabled
                    ? "Disable Funnel"
                    : "Enable Funnel"}
              </Button>
            </div>

            {/* Connect / Reconfigure Form */}
            <form onSubmit={handleUp} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="tailscale-auth-key">Auth Key (optional)</Label>
                  <div className="relative">
                    <Input
                      id="tailscale-auth-key"
                      type={showAuthKey ? "text" : "password"}
                      placeholder="tskey-auth-..."
                      value={authKey}
                      onChange={(e) => setAuthKey(e.target.value)}
                      className="font-mono text-xs pr-10"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAuthKey(!showAuthKey)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      title={showAuthKey ? "Hide auth key" : "Show auth key"}
                    >
                      {showAuthKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="tailscale-hostname">Node Hostname (optional)</Label>
                  <Input
                    id="tailscale-hostname"
                    type="text"
                    placeholder="clouddeck-node"
                    value={hostname}
                    onChange={(e) => setHostname(e.target.value)}
                    className="font-mono text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={enableSSH}
                    onChange={(e) => setEnableSSH(e.target.checked)}
                    className="h-4 w-4 rounded border-border text-brand focus:ring-brand"
                  />
                  <Terminal className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>Enable Tailscale SSH (`--ssh`)</span>
                </label>

                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={connecting}
                >
                  {connecting ? (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {connecting ? "Connecting..." : connected ? "Update & Reconnect" : "Connect Tailscale"}
                </Button>
              </div>
            </form>
          </>
        )}
      </CardBody>
    </Card>
  );
}
