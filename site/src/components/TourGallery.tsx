"use client";

import { useState } from "react";
import {
  Globe,
  LayoutGrid,
  Server,
  Bot,
  Shield,
  GitBranch,
  Check,
  RotateCcw,
  HeartPulse,
  Database,
  Activity,
  Copy,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { spring, transition, useShouldReduceMotion } from "@animate-ui/react/utils/motion";
import { ScrollReveal } from "./ScrollReveal";
import { handleTabListKeyDown } from "./tablist";

interface Subsystem {
  id: string;
  tag: string;
  label: string;
  icon: typeof Globe;
  title: string;
  userStory: string;
  specs: { label: string; value: string }[];
  highlights: string[];
}

export function TourGallery() {
  const [activeTab, setActiveTab] = useState<string>("sites");
  const [selectedPhp, setSelectedPhp] = useState<string>("8.4");
  const [selectedDbEngine, setSelectedDbEngine] = useState<"mysql" | "postgres" | "redis">("mysql");
  const [dbCloned, setDbCloned] = useState<boolean>(false);
  const [doctorDiagnosing, setDoctorDiagnosing] = useState<boolean>(false);
  const [doctorScore, setDoctorScore] = useState<number>(98);
  const [rollbackSuccess, setRollbackSuccess] = useState<boolean>(false);
  const reduce = useShouldReduceMotion();

  const subsystems: Subsystem[] = [
    {
      id: "sites",
      tag: "Hosting",
      label: "Websites",
      icon: Globe,
      title: "Run websites and background jobs",
      userStory:
        "Launch WordPress, PHP, Node.js, Python, Go, or Rust apps alongside managed systemd queue daemons per site—no raw Nginx or supervisor configs.",
      specs: [
        { label: "Load speed", value: "Bare-metal Nginx" },
        { label: "Background workers", value: "Systemd queue daemons" },
        { label: "SSL certificates", value: "Auto-renewing HTTPS" },
        { label: "Runtimes", value: "PHP 8.1–8.4, Node, Rust" },
      ],
      highlights: [
        "Create WordPress, PHP, Node.js, Go, or Rust sites in seconds",
        "Dedicated systemd background workers & queue daemons per site",
        "Switch PHP versions per site from a simple dropdown",
        "Built-in file manager and code editor in your browser",
      ],
    },
    {
      id: "db",
      tag: "Databases",
      label: "Databases",
      icon: Database,
      title: "Built-in studio for MySQL, Postgres, and Redis",
      userStory:
        "Inspect tables and Redis keys, edit rows inline, build schemas visually with the DDL builder, and clone entire databases in one click.",
      specs: [
        { label: "Engines", value: "MySQL, Postgres, Redis" },
        { label: "Editing", value: "Inline CRUD & DDL" },
        { label: "Duplication", value: "1-click DB Clone" },
        { label: "Setup", value: "Zero external tools" },
      ],
      highlights: [
        "Unified browser studio for MySQL/MariaDB, PostgreSQL & Redis",
        "Inline row CRUD editing and visual table/column DDL builder",
        "Redis Key Browser with TTL inspection and value editing",
        "1-click DB Clone for instant staging copies or backups",
      ],
    },
    {
      id: "observability",
      tag: "Telemetry",
      label: "Traffic and uptime",
      icon: Activity,
      title: "Live HTTP traffic, slow endpoints, and 60s uptime",
      userStory:
        "Spot slow endpoints in real time, stream live SSE logs from Nginx and workers, and monitor uptime and SSL health every 60 seconds.",
      specs: [
        { label: "Traffic view", value: "Live HTTP inspector" },
        { label: "Bottlenecks", value: "Slow-endpoint alerts" },
        { label: "Health probes", value: "60s Uptime & SSL" },
        { label: "Log streaming", value: "Real-time SSE" },
      ],
      highlights: [
        "Live HTTP Traffic & Slow-Endpoint Inspector with p95 latency",
        "60-second automated Uptime & SSL certificate health monitor",
        "Zero-refresh Live SSE Log Streaming for sites and queue workers",
        "Instant visibility without paying for external APM tools",
      ],
    },
    {
      id: "git",
      tag: "Deployments",
      label: "Git previews",
      icon: GitBranch,
      title: "Branch previews, .env vault, and 1-click rollback",
      userStory:
        "Spin up isolated preview environments per Git branch, manage versioned .env secrets with 1-click rollback, and ship zero-downtime releases.",
      specs: [
        { label: "Branch previews", value: "Isolated per-branch URL" },
        { label: "Secrets vault", value: "Versioned .env + undo" },
        { label: "Deployments", value: "Zero-downtime swap" },
        { label: "Rollback", value: "Under 1 second" },
      ],
      highlights: [
        "Isolated Git Branch Preview Environments with automatic HTTPS",
        "Versioned .env & Secrets Vault with 1-click rollback",
        "Automatic deployment on push with zero-downtime swaps",
        "Full build logs and 1-click release rollback in the panel",
      ],
    },
    {
      id: "ai",
      tag: "Diagnostics",
      label: "Site Doctor",
      icon: Bot,
      title: "Automated diagnostics with DB check and live logs",
      userStory:
        "Site Doctor checks Nginx, SSL, PHP, and database connectivity, streams live SSE logs, and fixes common server issues in one click.",
      specs: [
        { label: "Health score", value: "0–100 rating" },
        { label: "DB diagnostics", value: "Site Doctor DB Check" },
        { label: "Log streaming", value: "Live SSE stream" },
        { label: "AI assistants", value: "Claude, Codex & Ollama" },
      ],
      highlights: [
        "Site Doctor DB Check verifies MySQL/Postgres reachability & grants",
        "1-click remediation for permissions, Nginx, and SSL",
        "Real-time SSE Log Streaming for instant debugging",
        "Built-in AI assistant drawer for quick troubleshooting",
      ],
    },
    {
      id: "appstore",
      tag: "Apps",
      label: "Apps and Docker",
      icon: LayoutGrid,
      title: "Deploy popular web apps in 1 click",
      userStory:
        "Install tools like Ghost, n8n, Plausible analytics, or Redis with a single click. CloudDeck handles containers, ports, and domain routing.",
      specs: [
        { label: "App catalog", value: "Ghost, n8n, Redis, MinIO" },
        { label: "Port assignment", value: "Automatic" },
        { label: "Domain routing", value: "Built-in reverse proxy" },
        { label: "Custom stacks", value: "Docker Compose YAML" },
      ],
      highlights: [
        "Curated 1-click catalog of open-source web apps",
        "Automatic reverse proxy connects your domain to the app",
        "Zero port conflicts with intelligent port allocation",
        "Paste your own Docker Compose file whenever needed",
      ],
    },
    {
      id: "fleet",
      tag: "Multi-server",
      label: "Server fleet",
      icon: Server,
      title: "Multi-server fleet control from one dashboard",
      userStory:
        "Manage servers across Hetzner, DigitalOcean, AWS, or bare metal from one unified control plane without logging into separate panels.",
      specs: [
        { label: "Sync", value: "Live heartbeats" },
        { label: "Providers", value: "Any Linux VPS" },
        { label: "Security", value: "Encrypted node tokens" },
        { label: "Switching", value: "Instant" },
      ],
      highlights: [
        "Multi-server fleet control across all your Linux nodes",
        "Live CPU, memory, and disk usage for every server",
        "Switch between servers and deploy updates instantly",
        "No per-server licensing fees",
      ],
    },
    {
      id: "sec",
      tag: "Protection",
      label: "Mail and security",
      icon: Shield,
      title: "Mail deliverability, S3 backups, and audit logs",
      userStory:
        "Verify MX/SPF/DKIM/DMARC/PTR records automatically, restore individual files from .zip backups synced to S3, and review immutable audit logs.",
      specs: [
        { label: "Deliverability", value: "MX/SPF/DKIM/DMARC/PTR" },
        { label: "Backups", value: "Selective .zip + S3" },
        { label: "Compliance", value: "Immutable Audit Logs" },
        { label: "Account", value: "2FA + Fail2ban" },
      ],
      highlights: [
        "Mail & DNS Deliverability Checker (MX, SPF, DKIM, DMARC, PTR)",
        "Selective .zip Restore & automated S3 Replication",
        "Full Audit Logs tracking panel, vault, and fleet changes",
        "UFW firewall, Fail2ban, and Two-Factor Authentication",
      ],
    },
  ];

  const current = subsystems.find((s) => s.id === activeTab) || subsystems[0];

  const handleCloneDb = () => {
    setDbCloned(true);
    setTimeout(() => {
      setDbCloned(false);
    }, 2200);
  };

  const handleRunDoctor = () => {
    setDoctorDiagnosing(true);
    setTimeout(() => {
      setDoctorDiagnosing(false);
      setDoctorScore(100);
    }, 650);
  };

  const handleRollback = () => {
    setRollbackSuccess(true);
    setTimeout(() => {
      setRollbackSuccess(false);
    }, 2500);
  };

  return (
    <section id="tour" className="bg-white py-20 sm:py-28">
      <div className="site-wrap">
        <ScrollReveal>
          <div className="section-intro">
            <h2>Try the hosting panel</h2>
            <p>
              Switch PHP versions, explore a database or run a site check. These examples use sample data and won’t change your server.
            </p>
          </div>
        </ScrollReveal>

        <ScrollReveal delay={0.08}>
          <div className="mt-12 grid gap-6 lg:grid-cols-[240px_minmax(0,1fr)]">
          <div
            className="grid grid-cols-2 content-start gap-1.5 sm:grid-cols-4 lg:grid-cols-1"
            role="tablist"
            aria-label="Tour topic"
          >
            {subsystems.map(({ id, icon: Icon, label }, idx) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  id={`tour-tab-${id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls="tour-tabpanel"
                  tabIndex={active ? 0 : -1}
                  onClick={() => setActiveTab(id)}
                  onKeyDown={(e) =>
                    handleTabListKeyDown(
                      e,
                      subsystems.map((s) => s.id),
                      idx,
                      setActiveTab,
                      "tour-tab",
                      "both"
                    )
                  }
                  className={`relative flex min-h-12 items-center gap-2.5 rounded-full px-4 py-2.5 text-left text-xs font-medium transition-colors sm:text-sm ${
                    active ? "text-white" : "text-[#52525b] hover:bg-[#fafafc] hover:text-[#111113]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="tour-active-pill"
                      transition={spring.selection}
                      className="absolute inset-0 rounded-full bg-[#111113] shadow-[0_6px_18px_-6px_rgba(17,17,19,0.45)]"
                      aria-hidden="true"
                    />
                  )}
                  <Icon className="relative z-10 shrink-0" />
                  <span className="relative z-10 truncate">{label}</span>
                </button>
              );
            })}
          </div>

          <motion.div
            layout
            transition={transition.panelHeight}
            className="halo-card min-w-0 overflow-hidden p-5 sm:p-8"
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={current.id}
                id="tour-tabpanel"
                role="tabpanel"
                aria-labelledby={`tour-tab-${current.id}`}
                initial={{
                  opacity: 0,
                  y: reduce ? 0 : 8,
                  scale: reduce ? 1 : 0.985,
                  filter: "blur(8px)",
                }}
                animate={{
                  opacity: 1,
                  y: 0,
                  scale: 1,
                  filter: "blur(0px)",
                  transition: transition.panelIn,
                }}
                exit={{
                  opacity: 0,
                  y: reduce ? 0 : -6,
                  scale: reduce ? 1 : 0.985,
                  filter: "blur(8px)",
                  transition: transition.panelOut,
                }}
                className="grid grid-cols-1 items-start gap-8 xl:grid-cols-12"
              >
                <div className="flex h-full min-w-0 flex-col justify-between xl:col-span-6">
                  <div>
                    <div className="inline-flex items-center gap-2 rounded-full bg-[#111113] px-3 py-1 text-xs font-semibold text-white">
                      <current.icon className="h-3.5 w-3.5 text-[#FF8A5B]" />
                      <span>{current.label}</span>
                    </div>

                    <h3 className="mt-4 text-xl font-bold tracking-tight text-[#111113] sm:text-2xl">
                      {current.title}
                    </h3>

                    <p className="mt-3 text-sm leading-relaxed text-[#52525b]">
                      {current.userStory}
                    </p>

                    <div className="mt-6 space-y-2.5">
                      {current.highlights.map((item, idx) => (
                        <div key={idx} className="flex items-start gap-2.5 text-xs text-[#111113] sm:text-sm">
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#FF6B3D]" />
                          <span>{item}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-8 grid grid-cols-2 gap-3 border-t border-black/[0.06] pt-6">
                    {current.specs.map((spec, idx) => (
                      <div key={idx} className="rounded-2xl border border-black/[0.05] bg-[#fafafc] p-3">
                        <div className="text-xs text-[#71717a]">{spec.label}</div>
                        <div className="mt-0.5 text-xs font-semibold text-[#111113] sm:text-sm">{spec.value}</div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="min-w-0 rounded-2xl border border-black/[0.06] bg-[#fafafc] p-4 sm:p-6 xl:col-span-6">
                  {current.id === "sites" && (
                    <div>
                      <div className="flex items-center justify-between border-b border-black/[0.06] pb-3">
                        <span className="text-xs font-semibold text-[#111113]">Example websites</span>
                        <span className="rounded-full bg-[#111113] px-2.5 py-0.5 text-xs font-medium text-white">
                          Online
                        </span>
                      </div>

                      <div className="mt-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-black/[0.06] bg-white p-3.5">
                          <div>
                            <div className="text-xs font-semibold text-[#111113]">island.example</div>
                            <div className="text-xs text-[#52525b]">WordPress · HTTPS</div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-[#52525b]">PHP:</span>
                            <select
                              aria-label="PHP version"
                              value={selectedPhp}
                              onChange={(e) => setSelectedPhp(e.target.value)}
                              className="rounded-full border border-black/15 bg-[#fafafc] px-3 py-1 text-xs font-medium text-[#111113] tabular-nums"
                            >
                              <option value="8.4">8.4</option>
                              <option value="8.3">8.3</option>
                              <option value="8.2">8.2</option>
                              <option value="8.1">8.1</option>
                            </select>
                          </div>
                        </div>

                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.06] bg-white p-3.5">
                          <div>
                            <div className="text-xs font-semibold text-[#111113]">client-app.io</div>
                            <div className="text-xs text-[#52525b]">Next.js • Node.js 22</div>
                          </div>
                          <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                            SSL Active
                          </span>
                        </div>

                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.06] bg-white p-3.5">
                          <div>
                            <div className="text-xs font-semibold text-[#111113]">api.rust-service.dev</div>
                            <div className="text-xs text-[#52525b]">Rust • Axum Binary</div>
                          </div>
                          <span className="rounded-full bg-[#FF6B3D]/10 px-2.5 py-0.5 text-xs font-medium text-[#D94A1E]">
                            Proxied
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {current.id === "db" && (
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.06] pb-3">
                        <span className="text-xs font-semibold text-[#111113]">Unified Database Studio</span>
                        <div
                          role="tablist"
                          aria-label="Database engine"
                          className="flex items-center gap-1 rounded-full border border-black/[0.06] bg-white p-0.5"
                        >
                          {(
                            [
                              { id: "mysql", label: "MySQL" },
                              { id: "postgres", label: "Postgres" },
                              { id: "redis", label: "Redis" },
                            ] as const
                          ).map((eng, idx, arr) => {
                            const active = selectedDbEngine === eng.id;
                            return (
                              <button
                                key={eng.id}
                                id={`db-engine-tab-${eng.id}`}
                                type="button"
                                role="tab"
                                aria-selected={active}
                                aria-controls="db-engine-tabpanel"
                                tabIndex={active ? 0 : -1}
                                onClick={() => setSelectedDbEngine(eng.id)}
                                onKeyDown={(e) =>
                                  handleTabListKeyDown(
                                    e,
                                    arr.map((x) => x.id),
                                    idx,
                                    setSelectedDbEngine,
                                    "db-engine-tab"
                                  )
                                }
                                className={`relative rounded-full px-2.5 py-1 text-xs font-medium transition-colors ${
                                  active ? "text-white" : "text-[#52525b] hover:text-[#111113]"
                                }`}
                              >
                                {active && (
                                  <motion.span
                                    layoutId="db-engine-pill"
                                    transition={spring.selection}
                                    className="absolute inset-0 rounded-full bg-[#111113]"
                                    aria-hidden="true"
                                  />
                                )}
                                <span className="relative z-10">{eng.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div
                        id="db-engine-tabpanel"
                        role="tabpanel"
                        aria-labelledby={`db-engine-tab-${selectedDbEngine}`}
                        className="mt-4 space-y-2 text-xs"
                      >
                        {selectedDbEngine === "redis" ? (
                          <>
                            <div className="flex items-center justify-between rounded-2xl border border-black/[0.06] bg-white p-3 tabular-nums">
                              <span className="font-medium text-[#111113]">session:usr_8492</span>
                              <span className="text-[#D94A1E]">TTL 3540s</span>
                            </div>
                            <div className="flex items-center justify-between rounded-2xl border border-black/[0.06] bg-white p-3 tabular-nums">
                              <span className="font-medium text-[#111113]">queue:emails:pending</span>
                              <span className="text-emerald-700">List (14)</span>
                            </div>
                            <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3 tabular-nums">
                              <span className="text-[#52525b]">rate_limit:api:10.0.1</span>
                              <span className="text-[#71717a]">String</span>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="flex items-center justify-between rounded-2xl border border-black/[0.06] bg-white p-3">
                              <div>
                                <span className="font-semibold text-[#111113] tabular-nums">
                                  {selectedDbEngine === "mysql" ? "app_prod.users" : "public.accounts"}
                                </span>
                                <div className="text-xs text-[#52525b]">Inline CRUD • DDL Builder</div>
                              </div>
                              <span className="font-medium text-emerald-700 tabular-nums">12,480 rows</span>
                            </div>
                            <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                              <span className="text-[#52525b] tabular-nums">
                                {selectedDbEngine === "mysql" ? "app_prod.orders" : "public.invoices"}
                              </span>
                              <span className="text-[#71717a] tabular-nums">48,910 rows</span>
                            </div>
                          </>
                        )}
                      </div>

                      <div className="mt-4 flex items-center justify-between border-t border-black/[0.06] pt-3">
                        <span className="text-xs text-[#52525b]">Need a staging copy?</span>
                        <button
                          type="button"
                          onClick={handleCloneDb}
                          aria-live="polite"
                          className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all active:scale-[0.97] ${
                            dbCloned
                              ? "bg-emerald-600 text-white"
                              : "bg-[#111113] text-white hover:bg-[#27272a]"
                          }`}
                        >
                          <Copy className="h-3.5 w-3.5" />
                          <span>{dbCloned ? "Cloned to _staging" : "1-click DB Clone"}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {current.id === "observability" && (
                    <div>
                      <div className="flex items-center justify-between border-b border-black/[0.06] pb-3">
                        <span className="text-xs font-semibold text-[#111113]">HTTP Traffic &amp; 60s Monitor</span>
                        <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                          99.98% Uptime
                        </span>
                      </div>

                      <div className="mt-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.06] bg-white p-3">
                          <div>
                            <div className="font-semibold text-[#111113] tabular-nums">POST /api/checkout</div>
                            <div className="text-xs text-[#D97706]">Slow-Endpoint Alert • 200 OK</div>
                          </div>
                          <span className="font-semibold text-[#D97706] tabular-nums">412 ms</span>
                        </div>
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                          <div>
                            <div className="text-[#111113] tabular-nums">GET /v1/products</div>
                            <div className="text-xs text-[#52525b]">Nginx FastCGI • 200 OK</div>
                          </div>
                          <span className="text-emerald-700 tabular-nums">18 ms</span>
                        </div>
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                          <span className="text-[#52525b]">60s SSL &amp; Health Probe</span>
                          <span className="font-medium text-emerald-700">TLS valid • 82d</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {current.id === "appstore" && (
                    <div>
                      <div className="flex items-center justify-between border-b border-black/[0.06] pb-3">
                        <span className="text-xs font-semibold text-[#111113]">1-Click Application Center</span>
                        <span className="text-xs font-medium text-[#D94A1E]">Ready to install</span>
                      </div>

                      <div className="mt-4 grid grid-cols-2 gap-3">
                        {[
                          { name: "WordPress", tag: "CMS", desc: "Website & blog builder" },
                          { name: "Ghost", tag: "Publishing", desc: "Newsletter & blog" },
                          { name: "n8n", tag: "Automation", desc: "Workflow automation" },
                          { name: "Plausible", tag: "Analytics", desc: "Privacy-first stats" },
                        ].map((app) => (
                          <div key={app.name} className="rounded-2xl border border-black/[0.06] bg-white p-3.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-xs font-semibold text-[#111113]">{app.name}</span>
                              <span className="rounded-full bg-[#111113] px-2 py-0.5 text-[10px] font-medium text-white">
                                {app.tag}
                              </span>
                            </div>
                            <p className="mt-1.5 text-xs text-[#52525b]">{app.desc}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {current.id === "ai" && (
                    <div>
                      <div className="flex items-center justify-between border-b border-black/[0.06] pb-3">
                        <span className="text-xs font-semibold text-[#111113]">Site Doctor Health Check</span>
                        <span className="text-xs font-semibold text-emerald-700 tabular-nums" aria-live="polite">
                          Score: {doctorScore}/100
                        </span>
                      </div>

                      <div className="mt-4 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                          <span className="text-[#52525b]">Nginx &amp; Live SSE Logs</span>
                          <span className="font-medium text-emerald-700">Streaming</span>
                        </div>
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                          <span className="text-[#52525b]">SSL certificate expiry</span>
                          <span className="font-medium text-emerald-700">82 days left</span>
                        </div>
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                          <span className="text-[#52525b]">Site Doctor DB Check</span>
                          <span className="font-medium text-emerald-700">MySQL &amp; Postgres OK</span>
                        </div>
                      </div>

                      <div className="mt-5 flex items-center justify-between border-t border-black/[0.06] pt-3">
                        <span className="text-xs text-[#52525b]">All checks passing</span>
                        <button
                          type="button"
                          onClick={handleRunDoctor}
                          disabled={doctorDiagnosing}
                          className="flex items-center gap-1.5 rounded-full bg-[#111113] px-4 py-2 text-xs font-semibold text-white transition-all hover:bg-[#27272a] active:scale-[0.97]"
                        >
                          <HeartPulse className={`h-3.5 w-3.5 ${doctorDiagnosing ? "animate-spin" : ""}`} />
                          <span>{doctorDiagnosing ? "Checking..." : "Run health check"}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {current.id === "fleet" && (
                    <div>
                      <div className="flex items-center justify-between border-b border-black/[0.06] pb-3">
                        <span className="text-xs font-semibold text-[#111113]">Sample fleet nodes</span>
                        <span className="text-xs font-medium text-emerald-700">3 online</span>
                      </div>

                      <div className="mt-4 space-y-2.5 text-xs">
                        {[
                          { name: "Frankfurt Primary", meta: "Hetzner • 12 sites", cpu: "1.2% CPU" },
                          { name: "New York Replica", meta: "DigitalOcean • 6 sites", cpu: "0.8% CPU" },
                          { name: "Office Backup", meta: "Bare metal • 2 sites", cpu: "0.4% CPU" },
                        ].map((node) => (
                          <div key={node.name} className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                            <div className="flex items-center gap-2.5">
                              <span className="h-2 w-2 rounded-full bg-emerald-500" />
                              <div>
                                <div className="font-semibold text-[#111113]">{node.name}</div>
                                <div className="text-xs text-[#52525b]">{node.meta}</div>
                              </div>
                            </div>
                            <span className="font-medium text-[#111113] tabular-nums">{node.cpu}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {current.id === "git" && (
                    <div>
                      <div className="flex items-center justify-between border-b border-black/[0.06] pb-3">
                        <span className="text-xs font-semibold text-[#111113]">Branch Previews &amp; .env Vault</span>
                        <span className="text-xs font-medium text-emerald-700">Zero downtime</span>
                      </div>

                      <div className="mt-4 space-y-2 text-xs">
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.06] bg-white p-3">
                          <div>
                            <div className="font-semibold text-[#111113]">feat-billing.preview.app</div>
                            <div className="text-xs text-[#52525b]">Isolated Git branch preview • Auto SSL</div>
                          </div>
                          <span className="font-medium text-[#D94A1E]">Preview</span>
                        </div>
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.06] bg-white p-3">
                          <div>
                            <div className="font-semibold text-[#111113]">.env Secrets Vault (v12)</div>
                            <div className="text-xs text-[#52525b]">Release #42 • Versioned secrets</div>
                          </div>
                          <span className="font-medium text-emerald-700">Live</span>
                        </div>
                      </div>

                      <div className="mt-4 flex items-center justify-between">
                        <span className="text-xs text-[#52525b]">Need to revert?</span>
                        <button
                          type="button"
                          onClick={handleRollback}
                          aria-live="polite"
                          className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-all active:scale-[0.97] ${
                            rollbackSuccess
                              ? "bg-emerald-600 text-white"
                              : "bg-[#111113] text-white hover:bg-[#27272a]"
                          }`}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{rollbackSuccess ? "Restored previous version" : "1-click rollback"}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {current.id === "sec" && (
                    <div>
                      <div className="flex items-center justify-between border-b border-black/[0.06] pb-3">
                        <span className="text-xs font-semibold text-[#111113]">Security &amp; Mail Status</span>
                        <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-700">
                          Protected
                        </span>
                      </div>

                      <div className="mt-4 space-y-2.5 text-xs">
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                          <span className="text-[#111113]">Mail &amp; DNS Deliverability</span>
                          <span className="font-medium text-emerald-700">MX/SPF/DKIM/DMARC/PTR OK</span>
                        </div>
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                          <span className="text-[#111113]">Selective .zip Restore</span>
                          <span className="font-medium text-emerald-700">Synced to S3</span>
                        </div>
                        <div className="flex items-center justify-between rounded-2xl border border-black/[0.05] bg-white p-3">
                          <span className="text-[#111113]">Audit Logs &amp; 2FA</span>
                          <span className="font-medium text-emerald-700">Enabled</span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            </AnimatePresence>
          </motion.div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
