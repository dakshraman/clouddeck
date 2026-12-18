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
        "Multi-Server Server fleet across all your Linux nodes",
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
    <section id="tour" className="bg-[#FAF9F6] py-16 sm:py-24">
      <div className="site-wrap">
        <div className="section-intro">
          <h2>Try the hosting panel</h2>
          <p>Switch PHP versions, explore a database or run a site check. These examples use sample data and won’t change your server.</p>
        </div>

        <div className="mt-10 grid gap-6 lg:grid-cols-[224px_minmax(0,1fr)]">
          <div className="grid grid-cols-2 content-start gap-1 sm:grid-cols-4 lg:grid-cols-1" role="group" aria-label="Tour topic">
            {subsystems.map(({ id, icon: Icon, label }) => (
              <button key={id} type="button" aria-pressed={activeTab === id} onClick={() => setActiveTab(id)}
                className="flex min-h-12 items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-[#475854] hover:bg-black/5 aria-pressed:bg-[#e0efe9] aria-pressed:text-[#09554e] sm:text-sm">
                <Icon className="shrink-0" />{label}
              </button>
            ))}
          </div>

        <div className="min-w-0 rounded-2xl border border-black/10 bg-white p-4 sm:p-6">
            <div
              key={current.id}
              className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start"
            >
              <div className="xl:col-span-6 min-w-0 flex flex-col justify-between h-full">
                <div>
                  <div className="inline-flex items-center gap-2 rounded-md bg-[#0F766E]/10 px-2.5 py-1 text-xs font-semibold text-[#0F766E]">
                    <current.icon className="h-3.5 w-3.5" />
                    <span>{current.label}</span>
                  </div>

                  <h3 className="mt-3 text-xl sm:text-2xl font-semibold tracking-tight text-[#15332f]">
                    {current.title}
                  </h3>

                  <p className="mt-3 text-sm text-[#475854] leading-relaxed">
                    {current.userStory}
                  </p>

                  <div className="mt-6 space-y-2.5">
                    {current.highlights.map((item, idx) => (
                      <div key={idx} className="flex items-start gap-2.5 text-xs sm:text-sm text-[#15332f]">
                        <Check className="h-4 w-4 shrink-0 text-[#09695f] mt-0.5" />
                        <span>{item}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-8 grid grid-cols-2 gap-3 pt-6 border-t border-black/10">
                  {current.specs.map((spec, idx) => (
                    <div key={idx} className="rounded-lg bg-[#FAF9F6] border border-black/5 p-2.5">
                      <div className="text-xs text-[#475854]">{spec.label}</div>
                      <div className="mt-0.5 text-xs sm:text-sm font-semibold text-[#15332f]">{spec.value}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="xl:col-span-6 min-w-0 rounded-xl border border-black/10 bg-[#FAF9F6] p-4 sm:p-6">
                {current.id === "sites" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#15332f]">Example websites</span>
                      <span className="text-xs font-medium text-[#09695f] bg-[#09695f]/10 px-2 py-0.5 rounded-full">
                        Online
                      </span>
                    </div>

                    <div className="mt-4 space-y-3">
                      <div className="rounded-lg border border-black/10 bg-white p-3 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-semibold text-[#15332f]">island.example</div>
                          <div className="text-xs text-[#475854]">WordPress · HTTPS</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[#475854]">PHP:</span>
                          <select
                            aria-label="PHP version" value={selectedPhp}
                            onChange={(e) => setSelectedPhp(e.target.value)}
                            className="rounded-md border border-black/15 bg-[#FAF9F6] px-2 py-1 text-xs text-[#0F766E] tabular-nums"
                          >
                            <option value="8.4">8.4</option>
                            <option value="8.3">8.3</option>
                            <option value="8.2">8.2</option>
                            <option value="8.1">8.1</option>
                          </select>
                        </div>
                      </div>

                      <div className="rounded-lg border border-black/10 bg-white p-3 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-semibold text-[#15332f]">client-app.io</div>
                          <div className="text-xs text-[#475854]">Next.js • Node.js 22</div>
                        </div>
                        <span className="text-xs font-medium text-[#09695f] bg-[#09695f]/10 px-2 py-0.5 rounded">
                          SSL Active
                        </span>
                      </div>

                      <div className="rounded-lg border border-black/10 bg-white p-3 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-semibold text-[#15332f]">api.rust-service.dev</div>
                          <div className="text-xs text-[#475854]">Rust • Axum Binary</div>
                        </div>
                        <span className="text-xs font-medium text-[#0F766E] bg-[#0F766E]/10 px-2 py-0.5 rounded">
                          Proxied
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {current.id === "db" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#15332f]">Unified Database Studio</span>
                      <div className="flex items-center gap-1">
                        {(
                          [
                            { id: "mysql", label: "MySQL" },
                            { id: "postgres", label: "Postgres" },
                            { id: "redis", label: "Redis" },
                          ] as const
                        ).map((eng) => (
                          <button
                            key={eng.id}
                            type="button"
                            onClick={() => setSelectedDbEngine(eng.id)}
                            className={`rounded-md px-2 py-0.5 text-xs font-medium transition-colors ${
                              selectedDbEngine === eng.id
                                ? "bg-[#0F766E] text-white"
                                : "bg-white text-[#475854] border border-black/10 hover:text-[#15332f]"
                            }`}
                          >
                            {eng.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 space-y-2 text-xs">
                      {selectedDbEngine === "redis" ? (
                        <>
                          <div className="p-2.5 rounded-lg bg-white border border-black/10 flex items-center justify-between tabular-nums">
                            <span className="text-[#15332f]">session:usr_8492</span>
                            <span className="text-[#0F766E]">TTL 3540s</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-white border border-black/10 flex items-center justify-between tabular-nums">
                            <span className="text-[#15332f]">queue:emails:pending</span>
                            <span className="text-[#09695f]">List (14)</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-white border border-black/5 flex items-center justify-between tabular-nums">
                            <span className="text-[#475854]">rate_limit:api:10.0.1</span>
                            <span className="text-[#536460]">String</span>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="p-2.5 rounded-lg bg-white border border-black/10 flex items-center justify-between">
                            <div>
                              <span className="tabular-nums font-semibold text-[#15332f]">
                                {selectedDbEngine === "mysql" ? "app_prod.users" : "public.accounts"}
                              </span>
                              <div className="text-xs text-[#475854]">Inline CRUD • DDL Builder</div>
                            </div>
                            <span className="text-[#09695f] tabular-nums">12,480 rows</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-white border border-black/5 flex items-center justify-between">
                            <span className="tabular-nums text-[#475854]">
                              {selectedDbEngine === "mysql" ? "app_prod.orders" : "public.invoices"}
                            </span>
                            <span className="text-[#536460] tabular-nums">48,910 rows</span>
                          </div>
                        </>
                      )}
                    </div>

                    <div className="mt-4 pt-3 border-t border-black/10 flex items-center justify-between">
                      <span className="text-xs text-[#475854]">Need a staging copy?</span>
                      <button
                        type="button"
                        onClick={handleCloneDb}
                        className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                          dbCloned
                            ? "border-[#09695f] bg-[#09695f]/10 text-[#09695f]"
                            : "border-black/15 bg-white text-[#15332f] hover:bg-[#FAF9F6]"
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
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#15332f]">HTTP Traffic &amp; 60s Monitor</span>
                      <span className="text-xs font-medium text-[#09695f] bg-[#09695f]/10 px-2 py-0.5 rounded-full">
                        99.98% Uptime
                      </span>
                    </div>

                    <div className="mt-4 space-y-2 text-xs">
                      <div className="p-2.5 rounded-lg bg-white border border-black/10 flex items-center justify-between">
                        <div>
                          <div className="tabular-nums font-semibold text-[#15332f]">POST /api/checkout</div>
                          <div className="text-xs text-[#D97706]">Slow-Endpoint Alert • 200 OK</div>
                        </div>
                        <span className="tabular-nums font-semibold text-[#D97706]">412 ms</span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white border border-black/5 flex items-center justify-between">
                        <div>
                          <div className="tabular-nums text-[#15332f]">GET /v1/products</div>
                          <div className="text-xs text-[#475854]">Nginx FastCGI • 200 OK</div>
                        </div>
                        <span className="tabular-nums text-[#09695f]">18 ms</span>
                      </div>
                      <div className="p-2.5 rounded-lg bg-white border border-black/5 flex items-center justify-between">
                        <span className="text-[#475854]">60s SSL &amp; Health Probe</span>
                        <span className="text-[#09695f] font-medium">TLS valid • 82d</span>
                      </div>
                    </div>
                  </div>
                )}

                {current.id === "appstore" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#15332f]">1-Click Application Center</span>
                      <span className="text-xs font-medium text-[#0F766E]">Ready to install</span>
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-3">
                      {[
                        { name: "WordPress", tag: "CMS", desc: "Website & blog builder" },
                        { name: "Ghost", tag: "Publishing", desc: "Newsletter & blog" },
                        { name: "n8n", tag: "Automation", desc: "Workflow automation" },
                        { name: "Plausible", tag: "Analytics", desc: "Privacy-first stats" },
                      ].map((app) => (
                        <div key={app.name} className="rounded-lg border border-black/10 bg-white p-3">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-[#15332f]">{app.name}</span>
                            <span className="text-xs font-medium text-[#0F766E] bg-[#0F766E]/10 px-1.5 py-0.5 rounded">
                              {app.tag}
                            </span>
                          </div>
                          <p className="mt-1 text-xs text-[#475854]">{app.desc}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {current.id === "ai" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#15332f]">Site Doctor Health Check</span>
                      <span className="text-xs tabular-nums font-semibold text-[#09695f]">
                        Score: {doctorScore}/100
                      </span>
                    </div>

                    <div className="mt-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#475854]">Nginx &amp; Live SSE Logs</span>
                        <span className="text-[#09695f] font-medium">Streaming</span>
                      </div>
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#475854]">SSL certificate expiry</span>
                        <span className="text-[#09695f] font-medium">82 days left</span>
                      </div>
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#475854]">Site Doctor DB Check</span>
                        <span className="text-[#09695f] font-medium">MySQL &amp; Postgres OK</span>
                      </div>
                    </div>

                    <div className="mt-5 pt-3 border-t border-black/10 flex justify-between items-center">
                      <span className="text-xs text-[#475854]">All checks passing</span>
                      <button
                        type="button"
                        onClick={handleRunDoctor}
                        disabled={doctorDiagnosing}
                        className="flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#115E59] transition-colors"
                      >
                        <HeartPulse className={`h-3.5 w-3.5 ${doctorDiagnosing ? "animate-spin" : ""}`} />
                        <span>{doctorDiagnosing ? "Checking..." : "Run health check"}</span>
                      </button>
                    </div>
                  </div>
                )}

                {current.id === "fleet" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#15332f]">Connected Servers</span>
                      <span className="text-xs font-medium text-[#09695f]">3 online</span>
                    </div>

                    <div className="mt-4 space-y-2.5 text-xs">
                      {[
                        { name: "Frankfurt Primary", meta: "Hetzner • 12 sites", cpu: "1.2% CPU" },
                        { name: "New York Replica", meta: "DigitalOcean • 6 sites", cpu: "0.8% CPU" },
                        { name: "Office Backup", meta: "Bare metal • 2 sites", cpu: "0.4% CPU" },
                      ].map((node) => (
                        <div key={node.name} className="p-3 rounded-lg bg-white border border-black/5 flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <span className="h-2 w-2 rounded-full bg-[#09695f]" />
                            <div>
                              <div className="font-semibold text-[#15332f]">{node.name}</div>
                              <div className="text-xs text-[#475854]">{node.meta}</div>
                            </div>
                          </div>
                          <span className="text-[#0F766E] tabular-nums">{node.cpu}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {current.id === "git" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#15332f]">Branch Previews &amp; .env Vault</span>
                      <span className="text-xs font-medium text-[#09695f]">Zero downtime</span>
                    </div>

                    <div className="mt-4 space-y-2 text-xs">
                      <div className="p-3 rounded-lg bg-white border border-black/10 flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-[#15332f]">feat-billing.preview.app</div>
                          <div className="text-xs text-[#475854]">Isolated Git branch preview • Auto SSL</div>
                        </div>
                        <span className="text-[#0F766E] font-medium">Preview</span>
                      </div>
                      <div className="p-3 rounded-lg bg-white border border-black/10 flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-[#15332f]">.env Secrets Vault (v12)</div>
                          <div className="text-xs text-[#475854]">Release #42 • Versioned secrets</div>
                        </div>
                        <span className="text-[#09695f] font-medium">Live</span>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between">
                      <span className="text-xs text-[#475854]">Need to revert?</span>
                      <button
                        type="button"
                        onClick={handleRollback}
                        className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                          rollbackSuccess
                            ? "border-[#09695f] bg-[#09695f]/10 text-[#09695f]"
                            : "border-black/15 bg-white text-[#15332f] hover:bg-[#FAF9F6]"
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
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#15332f]">Security &amp; Mail Status</span>
                      <span className="text-xs font-medium text-[#09695f] bg-[#09695f]/10 px-2 py-0.5 rounded-full">
                        Protected
                      </span>
                    </div>

                    <div className="mt-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#15332f]">Mail &amp; DNS Deliverability</span>
                        <span className="text-[#09695f] font-medium">MX/SPF/DKIM/DMARC/PTR OK</span>
                      </div>
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#15332f]">Selective .zip Restore</span>
                        <span className="text-[#09695f] font-medium">Synced to S3</span>
                      </div>
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#15332f]">Audit Logs &amp; 2FA</span>
                        <span className="text-[#09695f] font-medium">Enabled</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
        </div>
        </div>
      </div>
    </section>
  );
}
