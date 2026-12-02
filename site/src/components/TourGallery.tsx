"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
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
  const [doctorDiagnosing, setDoctorDiagnosing] = useState<boolean>(false);
  const [doctorScore, setDoctorScore] = useState<number>(98);
  const [rollbackSuccess, setRollbackSuccess] = useState<boolean>(false);

  const subsystems: Subsystem[] = [
    {
      id: "sites",
      tag: "Hosting",
      label: "Websites & Runtimes",
      icon: Globe,
      title: "Host fast websites with zero fuss",
      userStory:
        "Launch WordPress, WooCommerce, PHP, Node.js, Python, Go, or Rust apps. Add domains, enable HTTPS in one click, and never edit raw server configs.",
      specs: [
        { label: "Load speed", value: "Bare-metal Nginx" },
        { label: "Memory per site", value: "~14 MB" },
        { label: "SSL certificates", value: "Auto-renewing HTTPS" },
        { label: "Runtimes", value: "PHP 8.1–8.4, Node, Rust" },
      ],
      highlights: [
        "Create WordPress or custom websites in seconds",
        "Free automatic SSL certificates that renew themselves",
        "Switch PHP versions per site from a simple dropdown",
        "Built-in file manager and code editor in your browser",
      ],
    },
    {
      id: "appstore",
      tag: "Apps",
      label: "App Store & Docker",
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
      id: "ai",
      tag: "Diagnostics",
      label: "Site Doctor",
      icon: Bot,
      title: "An automated doctor that fixes server issues",
      userStory:
        "Never get stuck on broken permissions or stopped services. Site Doctor checks your server health and fixes common issues in one click.",
      specs: [
        { label: "Health score", value: "0–100 rating" },
        { label: "Auto-repair", value: "1-click remediation" },
        { label: "Checks", value: "Nginx, SSL, PHP & DB" },
        { label: "AI assistants", value: "Claude, Codex & Ollama" },
      ],
      highlights: [
        "Instant 0–100 health check across all server services",
        "1-click button to fix permissions and masked units",
        "Clear explanations in plain language",
        "Built-in AI assistant drawer for quick troubleshooting",
      ],
    },
    {
      id: "fleet",
      tag: "Multi-server",
      label: "Fleet Management",
      icon: Server,
      title: "Control multiple servers from one dashboard",
      userStory:
        "Manage servers across Hetzner, DigitalOcean, AWS, or bare metal from one clean panel without logging in and out of separate dashboards.",
      specs: [
        { label: "Sync", value: "Live heartbeats" },
        { label: "Providers", value: "Any Linux VPS" },
        { label: "Security", value: "Encrypted node tokens" },
        { label: "Switching", value: "Instant" },
      ],
      highlights: [
        "Manage multiple Linux servers from one unified screen",
        "Live CPU, memory, and disk usage for every node",
        "Switch between servers instantly",
        "No per-server licensing fees",
      ],
    },
    {
      id: "git",
      tag: "Deployments",
      label: "GitHub Sync & Undo",
      icon: GitBranch,
      title: "Zero-downtime updates with instant rollback",
      userStory:
        "Push code to GitHub or GitLab and update your site automatically. If an update ever breaks something, restore the previous version in one click.",
      specs: [
        { label: "Deployments", value: "Zero-downtime swap" },
        { label: "Rollback", value: "Under 1 second" },
        { label: "Webhooks", value: "GitHub & GitLab" },
        { label: "History", value: "Last 5 releases saved" },
      ],
      highlights: [
        "Automatic deployment when you push to your branch",
        "Visitors never see downtime during updates",
        "1-click rollback button to undo a bad deploy",
        "Full build logs visible directly in the panel",
      ],
    },
    {
      id: "sec",
      tag: "Protection",
      label: "Domains, Mail & Security",
      icon: Shield,
      title: "Domains, business email, and built-in security",
      userStory:
        "Manage domains and DNS records, create @yourdomain.com mailboxes with Roundcube webmail, and protect your server with 2FA and Fail2ban.",
      specs: [
        { label: "Email", value: "Postfix + Roundcube" },
        { label: "Domains", value: "PowerDNS + DKIM/SPF" },
        { label: "Firewall", value: "UFW & Fail2ban" },
        { label: "Account", value: "2FA Authenticator" },
      ],
      highlights: [
        "Custom domain mailboxes with automatic DKIM & SPF",
        "Visual DNS record manager inside Domains",
        "Active firewall blocks brute-force attackers",
        "Two-factor authentication with recovery codes",
      ],
    },
  ];

  const current = subsystems.find((s) => s.id === activeTab) || subsystems[0];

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
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="text-center">
          <span className="inline-block rounded-full border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#0F766E]">
            Feature tour
          </span>
          <h2 className="mt-4 text-2xl font-semibold tracking-tight text-[#141413] sm:text-4xl">
            Everything made simple, fast, and visual
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm sm:text-base text-[#57534E]">
            See how CloudDeck turns server administration into clear, 1-click visual workflows.
          </p>
        </div>

        <div className="mt-9 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6" role="tablist">
          {subsystems.map((sub) => {
            const SubIcon = sub.icon;
            const isActive = activeTab === sub.id;
            return (
              <motion.button
                key={sub.id}
                role="tab"
                aria-selected={isActive}
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={() => setActiveTab(sub.id)}
                className={`flex flex-col items-start rounded-xl border p-3.5 text-left transition-colors ${
                  isActive
                    ? "border-[#0F766E] bg-white shadow-sm ring-1 ring-[#0F766E]/20"
                    : "border-black/10 bg-white/70 hover:bg-white hover:border-black/20"
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
                      isActive
                        ? "border-[#0F766E]/30 bg-[#0F766E]/10 text-[#0F766E]"
                        : "border-black/10 bg-[#FAF9F6] text-[#57534E]"
                    }`}
                  >
                    <SubIcon className="h-4 w-4" />
                  </div>
                  <span className="text-[11px] font-medium text-[#78716C]">{sub.tag}</span>
                </div>
                <span
                  className={`mt-3 text-xs font-medium ${
                    isActive ? "text-[#141413] font-semibold" : "text-[#57534E]"
                  }`}
                >
                  {sub.label}
                </span>
              </motion.button>
            );
          })}
        </div>

        <div className="mt-6 rounded-2xl border border-black/10 bg-white p-5 sm:p-8 shadow-sm">
          <AnimatePresence mode="wait">
            <motion.div
              key={current.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
            >
              <div className="lg:col-span-6 flex flex-col justify-between h-full">
                <div>
                  <div className="inline-flex items-center gap-2 rounded-md bg-[#0F766E]/10 px-2.5 py-1 text-xs font-semibold text-[#0F766E]">
                    <current.icon className="h-3.5 w-3.5" />
                    <span>{current.label}</span>
                  </div>

                  <h3 className="mt-3 text-xl sm:text-2xl font-semibold tracking-tight text-[#141413]">
                    {current.title}
                  </h3>

                  <p className="mt-3 text-sm text-[#57534E] leading-relaxed">
                    {current.userStory}
                  </p>

                  <div className="mt-6 space-y-2.5">
                    {current.highlights.map((item, idx) => (
                      <div key={idx} className="flex items-start gap-2.5 text-xs sm:text-sm text-[#141413]">
                        <Check className="h-4 w-4 shrink-0 text-[#059669] mt-0.5" />
                        <span>{item}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="mt-8 grid grid-cols-2 gap-3 pt-6 border-t border-black/10">
                  {current.specs.map((spec, idx) => (
                    <div key={idx} className="rounded-lg bg-[#FAF9F6] border border-black/5 p-2.5">
                      <div className="text-[11px] text-[#57534E]">{spec.label}</div>
                      <div className="mt-0.5 text-xs sm:text-sm font-semibold text-[#141413]">{spec.value}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-6 rounded-xl border border-black/10 bg-[#FAF9F6] p-4 sm:p-6">
                {current.id === "sites" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#141413]">Live Website Preview</span>
                      <span className="text-[11px] font-medium text-[#059669] bg-[#059669]/10 px-2 py-0.5 rounded-full">
                        Online
                      </span>
                    </div>

                    <div className="mt-4 space-y-3">
                      <div className="rounded-lg border border-black/10 bg-white p-3 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-semibold text-[#141413]">example-blog.com</div>
                          <div className="text-[11px] text-[#57534E]">WordPress • Nginx FastCGI</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs text-[#57534E]">PHP:</span>
                          <select
                            value={selectedPhp}
                            onChange={(e) => setSelectedPhp(e.target.value)}
                            className="rounded-md border border-black/15 bg-[#FAF9F6] px-2 py-1 text-xs text-[#0F766E] font-mono focus:outline-none"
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
                          <div className="text-xs font-semibold text-[#141413]">client-app.io</div>
                          <div className="text-[11px] text-[#57534E]">Next.js • Node.js 22</div>
                        </div>
                        <span className="text-xs font-medium text-[#059669] bg-[#059669]/10 px-2 py-0.5 rounded">
                          SSL Active
                        </span>
                      </div>

                      <div className="rounded-lg border border-black/10 bg-white p-3 flex items-center justify-between">
                        <div>
                          <div className="text-xs font-semibold text-[#141413]">api.rust-service.dev</div>
                          <div className="text-[11px] text-[#57534E]">Rust • Axum Binary</div>
                        </div>
                        <span className="text-xs font-medium text-[#0F766E] bg-[#0F766E]/10 px-2 py-0.5 rounded">
                          Proxied
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {current.id === "appstore" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#141413]">1-Click Application Center</span>
                      <span className="text-[11px] font-medium text-[#0F766E]">Ready to install</span>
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
                            <span className="text-xs font-semibold text-[#141413]">{app.name}</span>
                            <span className="text-[10px] font-medium text-[#0F766E] bg-[#0F766E]/10 px-1.5 py-0.5 rounded">
                              {app.tag}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-[#57534E]">{app.desc}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {current.id === "ai" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#141413]">Site Doctor Health Check</span>
                      <span className="text-[11px] font-mono font-semibold text-[#059669]">
                        Score: {doctorScore}/100
                      </span>
                    </div>

                    <div className="mt-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#57534E]">Nginx configuration</span>
                        <span className="text-[#059669] font-medium">Valid</span>
                      </div>
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#57534E]">SSL certificate expiry</span>
                        <span className="text-[#059669] font-medium">82 days left</span>
                      </div>
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#57534E]">Database connections</span>
                        <span className="text-[#059669] font-medium">Healthy</span>
                      </div>
                    </div>

                    <div className="mt-5 pt-3 border-t border-black/10 flex justify-between items-center">
                      <span className="text-xs text-[#57534E]">All checks passing</span>
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        onClick={handleRunDoctor}
                        disabled={doctorDiagnosing}
                        className="flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#115E59] transition-colors"
                      >
                        <HeartPulse className={`h-3.5 w-3.5 ${doctorDiagnosing ? "animate-spin" : ""}`} />
                        <span>{doctorDiagnosing ? "Checking..." : "Run health check"}</span>
                      </motion.button>
                    </div>
                  </div>
                )}

                {current.id === "fleet" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#141413]">Connected Servers</span>
                      <span className="text-[11px] font-medium text-[#059669]">3 online</span>
                    </div>

                    <div className="mt-4 space-y-2.5 text-xs">
                      {[
                        { name: "Frankfurt Primary", meta: "Hetzner • 12 sites", cpu: "1.2% CPU" },
                        { name: "New York Replica", meta: "DigitalOcean • 6 sites", cpu: "0.8% CPU" },
                        { name: "Office Backup", meta: "Bare metal • 2 sites", cpu: "0.4% CPU" },
                      ].map((node) => (
                        <div key={node.name} className="p-3 rounded-lg bg-white border border-black/5 flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <span className="h-2 w-2 rounded-full bg-[#059669]" />
                            <div>
                              <div className="font-semibold text-[#141413]">{node.name}</div>
                              <div className="text-[11px] text-[#57534E]">{node.meta}</div>
                            </div>
                          </div>
                          <span className="text-[#0F766E] font-mono">{node.cpu}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {current.id === "git" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#141413]">Release History</span>
                      <span className="text-[11px] font-medium text-[#059669]">Zero downtime</span>
                    </div>

                    <div className="mt-4 space-y-2 text-xs">
                      <div className="p-3 rounded-lg bg-white border border-black/10 flex items-center justify-between">
                        <div>
                          <div className="font-semibold text-[#141413]">Release #42 (Current)</div>
                          <div className="text-[11px] text-[#57534E]">Deployed from main • 1.4s</div>
                        </div>
                        <span className="text-[#059669] font-medium">Live</span>
                      </div>
                      <div className="p-3 rounded-lg bg-white border border-black/5 flex items-center justify-between">
                        <div>
                          <div className="font-medium text-[#57534E]">Release #41</div>
                          <div className="text-[11px] text-[#78716C]">Previous build</div>
                        </div>
                        <span className="text-[#78716C]">Saved</span>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between">
                      <span className="text-xs text-[#57534E]">Need to revert?</span>
                      <motion.button
                        whileTap={{ scale: 0.96 }}
                        type="button"
                        onClick={handleRollback}
                        className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                          rollbackSuccess
                            ? "border-[#059669] bg-[#059669]/10 text-[#059669]"
                            : "border-black/15 bg-white text-[#141413] hover:bg-[#FAF9F6]"
                        }`}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>{rollbackSuccess ? "Restored previous version" : "1-click rollback"}</span>
                      </motion.button>
                    </div>
                  </div>
                )}

                {current.id === "sec" && (
                  <div>
                    <div className="flex items-center justify-between pb-3 border-b border-black/10">
                      <span className="text-xs font-semibold text-[#141413]">Security &amp; Mail Status</span>
                      <span className="text-[11px] font-medium text-[#059669] bg-[#059669]/10 px-2 py-0.5 rounded-full">
                        Protected
                      </span>
                    </div>

                    <div className="mt-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#141413]">Business mailboxes &amp; Roundcube</span>
                        <span className="text-[#059669] font-medium">DKIM signed</span>
                      </div>
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#141413]">Domains &amp; DNS records</span>
                        <span className="text-[#059669] font-medium">PowerDNS active</span>
                      </div>
                      <div className="flex items-center justify-between p-2.5 rounded-lg bg-white border border-black/5">
                        <span className="text-[#141413]">Two-factor authentication</span>
                        <span className="text-[#059669] font-medium">Enabled</span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
