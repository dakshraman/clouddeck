"use client";

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpCircle,
  BellRing,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Lock,
  LogOut,
  Palette,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  Users,
  Network,
  Cloud,
  type LucideIcon,
} from "lucide-react";
import type { PanelSSLStatus, SystemInfo } from "@/lib/types";
import { apiFetch } from "@/components/api";
import { formatBytes, relativeTime, shortDateTime } from "@/components/format";
import { PageHeader } from "@/components/page-header";
import { usePreferences } from "@/components/preferences";
import { ThemePicker } from "@/components/theme-picker";
import { toast } from "@/components/ui/toaster";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/components/ui/cn";
import { Input, Label } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { TwoFactorCard } from "@/components/two-factor-card";
import { PanelSSLDialog } from "@/components/settings/panel-ssl-dialog";
import { NotificationsCard } from "@/components/settings/notifications-card";
import { CloudflareTunnelCard } from "@/components/tunnel/tunnel-card";
import { TailscaleCard } from "@/components/tunnel/tailscale-card";
import { PerformanceProfileCard } from "@/components/settings/performance-profile-card";
import { MaintenanceCard } from "@/components/settings/maintenance-card";
import { UsersRbacCard } from "@/components/settings/users-rbac-card";
import { FleetManager } from "@/components/fleet/fleet-manager";

interface Profile {
  username: string;
  email: string | null;
  createdAt: string;
  totpEnabled?: boolean;
}

interface MeResponse {
  user: Profile;
  session: {
    ttlDays: number;
    cookieSecure: boolean;
  };
  isDefaultPassword?: boolean;
}

interface PanelInfo {
  version: string;
  agentUrl: string;
  cookieSecure: boolean;
  sessionTtlDays: number;
  nodeVersion: string;
}

interface LatestRelease {
  version: string;
  url: string;
  publishedAt: string | null;
}

interface UpdatesResponse {
  panelVersion: string;
  latest: LatestRelease | null;
  checkedAt: string | null;
  error: string | null;
}

const INSTALL_COMMAND =
  "curl -fsSL https://github.com/dakshraman/clouddeck/releases/latest/download/install.sh | sudo bash";

const sections = [
  { id: "account", label: "Account", icon: UserRound },
  { id: "rbac", label: "Users & sub-accounts", icon: Users },
  { id: "fleet", label: "Fleet nodes", icon: Network },
  { id: "security", label: "Security", icon: ShieldCheck },
  { id: "panel-ssl", label: "Panel SSL & domain", icon: Globe },
  { id: "two-factor", label: "Two-factor auth", icon: KeyRound },
  { id: "alerts", label: "Alerts & notifications", icon: BellRing },
  { id: "tunnel", label: "Cloudflare tunnel", icon: Cloud },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "server", label: "Server", icon: Server },
  { id: "updates", label: "Updates", icon: ArrowUpCircle },
] as const;

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function formatUptime(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return "—";
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" });
}

function versionParts(version: string): number[] {
  return version
    .replace(/^v/, "")
    .split(/[.+-]/)
    .slice(0, 3)
    .map((part) => Number.parseInt(part, 10) || 0);
}

function isNewer(candidate: string, current: string): boolean {
  const next = versionParts(candidate);
  const installed = versionParts(current);
  for (let index = 0; index < 3; index += 1) {
    if ((next[index] ?? 0) !== (installed[index] ?? 0)) {
      return (next[index] ?? 0) > (installed[index] ?? 0);
    }
  }
  return false;
}

function SectionCard({
  id,
  icon: Icon,
  title,
  description,
  action,
  children,
}: {
  id: string;
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20">
      <Card>
        <CardHeader>
          <div className="flex min-w-0 items-start gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted/60 text-muted-foreground">
              <Icon size={16} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <CardTitle>{title}</CardTitle>
              <CardDescription>{description}</CardDescription>
            </div>
          </div>
          {action ? <div className="shrink-0">{action}</div> : null}
        </CardHeader>
        <CardBody>{children}</CardBody>
      </Card>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="mt-1 truncate text-sm text-foreground">{children}</dd>
    </div>
  );
}

export default function SettingsPage() {
  const router = useRouter();
  const { reduceMotion, setReduceMotion } = usePreferences();

  const [me, setMe] = useState<MeResponse | null>(null);
  const [panel, setPanel] = useState<PanelInfo | null>(null);
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [updates, setUpdates] = useState<UpdatesResponse | null>(null);

  const [accountLoading, setAccountLoading] = useState(true);
  const [sslStatus, setSslStatus] = useState<PanelSSLStatus | null>(null);
  const [sslLoading, setSslLoading] = useState(true);
  const [sslDialogOpen, setSslDialogOpen] = useState(false);
  const [sslDefaultTab, setSslDefaultTab] = useState<"self-signed" | "letsencrypt" | "custom">("letsencrypt");
  const [systemLoading, setSystemLoading] = useState(true);
  const [systemRefreshing, setSystemRefreshing] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [systemError, setSystemError] = useState<string | null>(null);
  const [updatesFetchError, setUpdatesFetchError] = useState<string | null>(null);
  const [updatesLoading, setUpdatesLoading] = useState(false);
  const [startingUpdate, setStartingUpdate] = useState(false);

  const [email, setEmail] = useState("");
  const [emailSaving, setEmailSaving] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSaving, setPasswordSaving] = useState(false);

  const [signingOut, setSigningOut] = useState(false);
  const [copied, setCopied] = useState(false);

  const loadUpdates = useCallback(async (refresh: boolean) => {
    setUpdatesLoading(true);
    setUpdatesFetchError(null);
    try {
      const result = await apiFetch<UpdatesResponse>(`/api/updates${refresh ? "?refresh=1" : ""}`);
      setUpdates(result);
      if (result.error) {
        toast.warning("Could not check for updates", {
          id: "settings-updates-error",
          description: result.error,
        });
      } else {
        toast.dismiss("settings-updates-error");
        if (refresh) {
          if (result.latest && result.panelVersion && isNewer(result.latest.version, result.panelVersion)) {
            toast.info(`CloudDeck v${result.latest.version} is available`, {
              id: "settings-updates-status",
            });
          } else if (result.latest) {
            toast.success("You are running the latest CloudDeck release", {
              id: "settings-updates-status",
            });
          } else {
            toast.info("No published release was found", {
              id: "settings-updates-status",
            });
          }
        }
      }
    } catch (err) {
      const msg = errorMessage(err, "Could not check for updates.");
      setUpdatesFetchError(msg);
      toast.warning("Could not check for updates", {
        id: "settings-updates-error",
        description: msg,
      });
    } finally {
      setUpdatesLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    apiFetch<MeResponse>("/api/auth/me")
      .then((result) => {
        if (cancelled) return;
        setMe(result);
        setEmail(result.user.email ?? "");
        toast.dismiss("settings-account-error");
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = errorMessage(err, "Failed to load your account.");
          setAccountError(msg);
          toast.error("Failed to load account", {
            id: "settings-account-error",
            description: msg,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setAccountLoading(false);
      });

    apiFetch<PanelInfo>("/api/panel")
      .then((result) => {
        if (!cancelled) {
          setPanel(result);
          toast.dismiss("settings-panel-error");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast.warning("Failed to load panel details", {
            id: "settings-panel-error",
            description: errorMessage(err, "Failed to load panel details."),
          });
        }
      });

    apiFetch<PanelSSLStatus>("/api/panel/ssl")
      .then((result) => {
        if (!cancelled) setSslStatus(result);
      })
      .catch(() => {
        if (!cancelled) {
          setSslStatus({
            enabled: false,
            type: "none",
            port: 2083,
            cookieSecure: false,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setSslLoading(false);
      });

    apiFetch<SystemInfo>("/api/system")
      .then((result) => {
        if (cancelled) return;
        setSystem(result);
        setSystemError(null);
        toast.dismiss("settings-system-error");
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = errorMessage(err, "Cannot reach the CloudDeck agent.");
          setSystemError(msg);
          toast.error("Cannot reach the CloudDeck agent", {
            id: "settings-system-error",
            description: msg,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setSystemLoading(false);
      });

    void loadUpdates(false);

    return () => {
      cancelled = true;
    };
  }, [loadUpdates]);

  async function refreshSystem() {
    if (systemRefreshing) return;
    setSystemRefreshing(true);
    try {
      setSystem(await apiFetch<SystemInfo>("/api/system"));
      setSystemError(null);
      toast.dismiss("settings-system-error");
    } catch (err) {
      const msg = errorMessage(err, "Cannot reach the CloudDeck agent.");
      setSystemError(msg);
      toast.error("Cannot reach the CloudDeck agent", {
        id: "settings-system-error",
        description: msg,
      });
    } finally {
      setSystemRefreshing(false);
    }
  }

  // The installer restarts the panel while it runs, so poll until the panel
  // reports a new version, then reload into the updated UI.
  async function onInstallUpdate() {
    if (!updates?.latest || startingUpdate) return;
    const target = updates.latest.version;
    if (
      !window.confirm(
        `Update CloudDeck to v${target}? The panel restarts once the update finishes.`,
      )
    ) {
      return;
    }
    setStartingUpdate(true);
    const before = updates.panelVersion;
    try {
      await apiFetch<{ started: boolean }>("/api/update", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: target }),
      });
      toast.info(`Updating to v${target}…`, {
        id: "settings-update-status",
        description: "The panel restarts; this page reloads when it is back.",
      });
    } catch (err) {
      toast.error("The update could not be started", {
        id: "settings-update-status",
        description: errorMessage(err, "The update could not be started."),
      });
      setStartingUpdate(false);
      return;
    }
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      void apiFetch<UpdatesResponse>("/api/updates")
        .then((result) => {
          if (result.panelVersion && result.panelVersion !== before) {
            clearInterval(timer);
            window.location.reload();
          }
        })
        .catch(() => {
          // The panel is restarting; keep waiting.
        });
      if (tries >= 60) {
        clearInterval(timer);
        setStartingUpdate(false);
        toast.error("Update timed out", {
          id: "settings-update-status",
          description:
            "The panel has not reported the new version yet. Check the server, then reload this page.",
        });
      }
    }, 5000);
  }

  async function saveEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!me || emailSaving) return;
    setEmailSaving(true);
    try {
      const result = await apiFetch<MeResponse>("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      setMe(result);
      setEmail(result.user.email ?? "");
      toast.success(result.user.email ? "Contact email saved" : "Contact email cleared");
    } catch (err) {
      toast.error("Could not save contact email", {
        description: errorMessage(err, "Could not save the contact email."),
      });
    } finally {
      setEmailSaving(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (passwordSaving) return;

    if (newPassword.length < 8) {
      toast.error("The new password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("The new passwords do not match");
      return;
    }

    setPasswordSaving(true);
    try {
      const result = await apiFetch<MeResponse>("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setMe(result);
      window.dispatchEvent(
        new CustomEvent("clouddeck:auth-updated", {
          detail: { isDefaultPassword: Boolean(result.isDefaultPassword) },
        }),
      );
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password changed", {
        description: "Use the new password the next time you sign in.",
      });
    } catch (err) {
      toast.error("Could not change password", {
        description: errorMessage(err, "Could not change the password."),
      });
    } finally {
      setPasswordSaving(false);
    }
  }

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // Sign out locally even if the request fails.
    }
    router.push("/login");
    router.refresh();
  }

  async function copyInstallCommand() {
    if (!navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(INSTALL_COMMAND);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const emailDirty = me ? email.trim() !== (me.user.email ?? "") : false;
  const panelVersion = panel?.version ?? updates?.panelVersion ?? null;
  const updateError = updates?.error ?? updatesFetchError;
  const updateAvailable = Boolean(
    updates?.latest && panelVersion && isNewer(updates.latest.version, panelVersion),
  );
  const runningAhead = Boolean(
    updates?.latest && panelVersion && isNewer(panelVersion, updates.latest.version),
  );

  return (
    <>
      <PageHeader
        title="Settings"
        description="Manage your account, security, appearance and this server."
      />

      <div className="grid gap-6 lg:grid-cols-[190px_minmax(0,1fr)]">
        <nav aria-label="Settings sections" className="lg:sticky lg:top-20 lg:self-start">
          <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
            {sections.map(({ id, label, icon: Icon }) => (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className="flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  <Icon size={14} aria-hidden="true" />
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6">
          <SectionCard
            id="account"
            icon={UserRound}
            title="Account"
            description="The identity used to sign in to this panel."
          >
            {accountLoading ? (
              <div className="grid gap-3">
                <Skeleton className="h-11 w-64" />
                <Skeleton className="h-9 w-full max-w-md" />
              </div>
            ) : accountError ? (
              <p className="text-sm text-muted-foreground">{accountError}</p>
            ) : me ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-sm font-medium text-foreground/90">
                    {me.user.username.slice(0, 1)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {me.user.username}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Panel administrator · member since {formatDate(me.user.createdAt)}
                    </p>
                  </div>
                  <Badge variant="indigo" className="ml-auto">
                    Administrator
                  </Badge>
                </div>

                <div className="h-px bg-border" />

                <form onSubmit={saveEmail} className="space-y-2">
                  <div>
                    <Label htmlFor="settings-email">Contact email</Label>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Used for account notices. It is never shown on hosted sites.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Input
                      id="settings-email"
                      type="email"
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                      }}
                      placeholder="you@example.com"
                      autoComplete="email"
                      className="sm:max-w-sm"
                    />
                    <Button type="submit" loading={emailSaving} disabled={!emailDirty}>
                      Save email
                    </Button>
                  </div>
                </form>
              </div>
            ) : null}
          </SectionCard>

          <div id="rbac">
            <UsersRbacCard />
          </div>

          <div id="fleet">
            <FleetManager />
          </div>

          <SectionCard
            id="security"
            icon={ShieldCheck}
            title="Security"
            description="Password and session policy for this panel."
          >
            <form onSubmit={changePassword} className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="current-password">Current password</Label>
                  <Input
                    id="current-password"
                    type="password"
                    value={currentPassword}
                    onChange={(event) => {
                      setCurrentPassword(event.target.value);
                    }}
                    autoComplete="current-password"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="new-password">New password</Label>
                  <Input
                    id="new-password"
                    type="password"
                    value={newPassword}
                    onChange={(event) => {
                      setNewPassword(event.target.value);
                    }}
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="confirm-password">Confirm new password</Label>
                  <Input
                    id="confirm-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(event) => {
                      setConfirmPassword(event.target.value);
                    }}
                    autoComplete="new-password"
                    minLength={8}
                    required
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="submit"
                  loading={passwordSaving}
                  disabled={!currentPassword || !newPassword || !confirmPassword}
                >
                  <KeyRound size={14} aria-hidden="true" />
                  Change password
                </Button>
                <p className="text-xs text-muted-foreground">
                  At least 8 characters. Your current session stays signed in.
                </p>
              </div>
            </form>

            <div className="my-5 h-px bg-border" />

            <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <Fact label="Session length">
                {me ? `${me.session.ttlDays} days` : "—"}
              </Fact>
              <Fact label="Session cookie">
                {me?.session.cookieSecure || sslStatus?.cookieSecure ? (
                  <Badge variant="green">Secure</Badge>
                ) : (
                  <Badge variant="amber">Not secure</Badge>
                )}
              </Fact>
              <Fact label="Panel SSL / HTTPS">
                {sslLoading ? (
                  <Skeleton className="h-5 w-20" />
                ) : sslStatus?.enabled ? (
                  <Badge variant="green">HTTPS Active</Badge>
                ) : (
                  <Badge variant="amber">HTTP Insecure</Badge>
                )}
              </Fact>
              <Fact label="Two-factor auth">
                {me?.user.totpEnabled ? (
                  <Badge variant="green">Enabled</Badge>
                ) : (
                  <Badge variant="neutral">Disabled</Badge>
                )}
              </Fact>
              <Fact label="Sign-in protection">bcrypt + signed session</Fact>
            </dl>

            {sslLoading ? (
              <div className="mt-4 rounded-lg border border-border bg-card/40 p-4">
                <Skeleton className="h-10 w-full" />
              </div>
            ) : sslStatus?.enabled ? (
              <div className="mt-4 flex flex-col gap-3 rounded-lg border border-success/30 bg-success/5 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck size={20} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-foreground">Panel HTTPS Active</p>
                      <Badge variant="green">HTTPS Active</Badge>
                      <Badge variant="neutral" className="capitalize">
                        {sslStatus.type.replace("-", " ")}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Issued by{" "}
                      <span className="font-medium text-foreground">
                        {sslStatus.issuer || "Self-signed CA"}
                      </span>
                      {sslStatus.expiresAt ? (
                        <>
                          {" "}
                          &bull; Expires{" "}
                          <span className="font-medium text-foreground">
                            {formatDate(sslStatus.expiresAt)}
                          </span>
                        </>
                      ) : null}
                      {sslStatus.domain ? (
                        <>
                          {" "}
                          &bull; Domain:{" "}
                          <span className="font-mono text-foreground">{sslStatus.domain}</span>
                        </>
                      ) : null}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSslDialogOpen(true)}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    Manage Panel SSL
                  </Button>
                </div>
              </div>
            ) : (
              <div className="mt-4 flex flex-col gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-400">
                    <ShieldAlert size={20} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-foreground">Panel SSL Not Active</p>
                      <Badge variant="amber">HTTP Insecure</Badge>
                    </div>
                    <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">
                      This panel is currently served over plain HTTP. Passwords and session cookies are transmitted unencrypted.
                      Install an SSL certificate to activate HTTPS encryption and mark session cookies as Secure.
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setSslDialogOpen(true)}
                  >
                    <ShieldCheck size={14} aria-hidden="true" />
                    Install Panel SSL
                  </Button>
                </div>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-border pt-4">
              <div>
                <p className="text-sm font-medium text-foreground">Sign out of this panel</p>
                <p className="text-xs text-muted-foreground">
                  The session cookie is cleared on this browser.
                </p>
              </div>
              <Button variant="outline" onClick={() => void signOut()} loading={signingOut}>
                <LogOut size={14} aria-hidden="true" />
                Sign out
              </Button>
            </div>
          </SectionCard>

          <SectionCard
            id="panel-ssl"
            icon={Globe}
            title="Panel SSL & Custom Domain"
            description="Bind a custom hostname and issue an automated Let's Encrypt SSL certificate for the panel on port 2083."
          >
            {sslLoading ? (
              <div className="space-y-3">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-10 w-56" />
              </div>
            ) : (
              <div className="space-y-4">
                <dl className="grid gap-4 sm:grid-cols-3">
                  <Fact label="Custom hostname">
                    {sslStatus?.domain ? (
                      <span className="font-mono text-foreground">{sslStatus.domain}</span>
                    ) : (
                      <span className="text-muted-foreground">Not bound</span>
                    )}
                  </Fact>
                  <Fact label="Panel port">
                    <span className="font-mono tabular-nums">{sslStatus?.port || 2083}</span>
                  </Fact>
                  <Fact label="HTTPS status">
                    {sslStatus?.enabled ? (
                      <Badge variant="green">
                        Active ({sslStatus.type.replace("-", " ")})
                      </Badge>
                    ) : (
                      <Badge variant="amber">HTTP only</Badge>
                    )}
                  </Fact>
                </dl>

                <div
                  className={cn(
                    "flex flex-col gap-4 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between",
                    sslStatus?.enabled && sslStatus.domain
                      ? "border-success/30 bg-success/5"
                      : "border-brand/30 bg-brand/5",
                  )}
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={cn(
                        "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg",
                        sslStatus?.enabled && sslStatus.domain
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                          : "bg-brand/15 text-brand",
                      )}
                    >
                      {sslStatus?.enabled && sslStatus.domain ? (
                        <ShieldCheck size={20} aria-hidden="true" />
                      ) : (
                        <Lock size={20} aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-sm font-medium text-foreground">
                        {sslStatus?.enabled && sslStatus.domain
                          ? `Panel bound to https://${sslStatus.domain}:${sslStatus.port || 2083}`
                          : "Bind a custom domain with Let's Encrypt SSL"}
                      </p>
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {sslStatus?.enabled && sslStatus.domain
                          ? `Certificate issued by ${sslStatus.issuer || "SSL CA"}${sslStatus.expiresAt ? ` · Expires ${formatDate(sslStatus.expiresAt)}` : ""}.`
                          : "Point an A/AAAA DNS record (e.g. panel.example.com) to this server's IP, then issue a free Let's Encrypt certificate to serve the panel over HTTPS on port 2083."}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setSslDefaultTab("letsencrypt");
                        setSslDialogOpen(true);
                      }}
                    >
                      <Lock size={14} aria-hidden="true" />
                      {sslStatus?.domain ? "Update Domain & SSL" : "Bind Custom Domain & SSL"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSslDefaultTab(sslStatus?.type === "custom" ? "custom" : "self-signed");
                        setSslDialogOpen(true);
                      }}
                    >
                      <ShieldCheck size={14} aria-hidden="true" />
                      Manage SSL
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </SectionCard>

          <TwoFactorCard
            initialEnabled={Boolean(me?.user.totpEnabled)}
            onStatusChange={(enabled) => {
              if (me) {
                setMe({
                  ...me,
                  user: {
                    ...me.user,
                    totpEnabled: enabled,
                  },
                });
              }
            }}
          />

          <div id="alerts">
            <NotificationsCard />
          </div>

          <div id="tunnel">
            <CloudflareTunnelCard />
            <TailscaleCard />
            <PerformanceProfileCard />
            <MaintenanceCard />
          </div>

          <SectionCard
            id="appearance"
            icon={Palette}
            title="Appearance"
            description="How the panel looks and moves on this browser."
          >
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">Theme</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Pick a palette. Changes apply instantly across the panel.
                </p>
              </div>
              <ThemePicker />
            </div>
            <div className="my-5 h-px bg-border" />
            <div className="flex items-start justify-between gap-6">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">Reduce motion</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Disable page transitions and decorative animation. When off, CloudDeck follows
                  your system&apos;s reduced-motion setting.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={reduceMotion}
                aria-label="Reduce motion"
                onClick={() => setReduceMotion(!reduceMotion)}
                className={cn(
                  "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                  reduceMotion ? "border-primary bg-primary" : "border-border bg-muted",
                )}
              >
                <span
                  className={cn(
                    "inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform",
                    reduceMotion ? "translate-x-6" : "translate-x-1",
                  )}
                />
              </button>
            </div>
            <div className="mt-4 rounded-lg border border-border bg-background/40 px-4 py-3 text-xs text-muted-foreground">
              Theme and motion preferences are stored in this browser only. They do not change the
              panel for other administrators.
            </div>
          </SectionCard>

          <SectionCard
            id="server"
            icon={Server}
            title="Server & agent"
            description="The machine and privileged service behind this panel."
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refreshSystem()}
                loading={systemRefreshing}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Refresh
              </Button>
            }
          >
            {systemLoading ? (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, index) => (
                  <Skeleton key={index} className="h-10" />
                ))}
              </div>
            ) : systemError ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm text-muted-foreground">{systemError}</span>
                <Button variant="secondary" size="sm" onClick={() => void refreshSystem()}>
                  Retry
                </Button>
              </div>
            ) : system ? (
              <>
                <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  <Fact label="Hostname">{system.hostname}</Fact>
                  <Fact label="Operating system">{system.os}</Fact>
                  <Fact label="Kernel">{system.kernel ?? "—"}</Fact>
                  <Fact label="Uptime">{formatUptime(system.uptimeSeconds)}</Fact>
                  <Fact label="CPU">
                    {system.cpu.cores} cores · {system.cpu.usagePercent.toFixed(0)}% used
                  </Fact>
                  <Fact label="Memory">
                    {formatBytes(system.memory.usedBytes)} / {formatBytes(system.memory.totalBytes)}
                  </Fact>
                  <Fact label="Disk">
                    {formatBytes(system.disk.usedBytes)} / {formatBytes(system.disk.totalBytes)} ·{" "}
                    {system.disk.mount}
                  </Fact>
                  <Fact label="Agent">
                    <span className="flex flex-wrap items-center gap-2">
                      <Badge variant="green">Online</Badge>
                      <span className="font-mono text-xs text-muted-foreground">
                        {system.agentVersion ? `v${system.agentVersion}` : "unknown"}
                      </span>
                      {system.dryRun ? <Badge variant="amber">Dry run</Badge> : null}
                    </span>
                  </Fact>
                  <Fact label="Agent time">
                    {system.agentTime ? shortDateTime(system.agentTime) : "—"}
                  </Fact>
                </dl>

                <div className="mt-5 grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
                  <Fact label="Agent endpoint">
                    <span className="font-mono text-xs">{panel?.agentUrl ?? "—"}</span>
                  </Fact>
                  <Fact label="Panel runtime">
                    {panel ? `CloudDeck v${panel.version} · Node ${panel.nodeVersion}` : "—"}
                  </Fact>
                </div>
              </>
            ) : null}
          </SectionCard>

          <SectionCard
            id="updates"
            icon={ArrowUpCircle}
            title="Updates"
            description="Release status for this panel and the CloudDeck agent."
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => void loadUpdates(true)}
                loading={updatesLoading}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Check now
              </Button>
            }
          >
            <dl className="grid gap-4 sm:grid-cols-3">
              <Fact label="Panel version">{panelVersion ? `v${panelVersion}` : "—"}</Fact>
              <Fact label="Agent version">
                {system?.agentVersion ? `v${system.agentVersion}` : "—"}
              </Fact>
              <Fact label="Latest release">
                {updates?.latest
                  ? `v${updates.latest.version}`
                  : updatesLoading
                    ? "Checking…"
                    : "—"}
              </Fact>
            </dl>

            <div className="mt-4">
              {updateError ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                  <span>
                    Could not check GitHub for the latest release ({updateError}). The server may be
                    offline or GitHub unreachable.
                  </span>
                </div>
              ) : !updates ? (
                <Skeleton className="h-10 w-full" />
              ) : updateAvailable && updates.latest ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
                  <div className="flex flex-wrap items-center gap-2 text-sm text-foreground">
                    <Badge variant="indigo">Update available</Badge>
                    <span>
                      CloudDeck v{updates.latest.version} is available (running v{panelVersion}).
                    </span>
                  </div>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={startingUpdate}
                    disabled={startingUpdate}
                    onClick={() => void onInstallUpdate()}
                  >
                    <ArrowUpCircle size={13} aria-hidden="true" />
                    Update now
                  </Button>
                </div>
              ) : runningAhead && updates.latest ? (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-foreground">
                  <Badge variant="green">Ahead</Badge>
                  <span>
                    Running a newer build (v{panelVersion}) than the latest published release (v
                    {updates.latest.version}).
                  </span>
                </div>
              ) : updates.latest ? (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-foreground">
                  <Badge variant="green">Up to date</Badge>
                  <span>You are running the latest CloudDeck release.</span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
                  <span>No published release was found.</span>
                </div>
              )}
            </div>

            <div className="mt-5 rounded-lg border border-border bg-background/50">
              <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
                <p className="text-xs font-medium text-muted-foreground">
                  Update from the server shell
                </p>
                <Button variant="ghost" size="sm" onClick={() => void copyInstallCommand()}>
                  {copied ? (
                    <CheckCircle2 size={13} aria-hidden="true" />
                  ) : (
                    <Copy size={13} aria-hidden="true" />
                  )}
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
              <code className="block overflow-x-auto px-4 py-3 font-mono text-xs text-foreground/90">
                {INSTALL_COMMAND}
              </code>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {updates?.checkedAt
                  ? `Last checked ${relativeTime(updates.checkedAt)}`
                  : "Not checked yet"}
              </span>
              {updates?.latest ? (
                <a
                  href={updates.latest.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-brand hover:underline"
                >
                  Release notes
                  <ExternalLink size={12} aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </SectionCard>
        </div>
      </div>

      <PanelSSLDialog
        open={sslDialogOpen}
        onOpenChange={setSslDialogOpen}
        currentStatus={sslStatus}
        defaultTab={sslDefaultTab}
        onStatusUpdated={(status) => {
          setSslStatus(status);
          if (me) {
            setMe({
              ...me,
              session: {
                ...me.session,
                cookieSecure: status.cookieSecure,
              },
            });
          }
        }}
      />
    </>
  );
}
