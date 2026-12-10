"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Shield,
  Cpu,
  Layers,
  Server,
  Database,
  Mail,
  Lock,
  Globe,
  Key,
  FileCode,
  Zap,
  Stethoscope,
  Clock,
  CheckCircle,
  GitBranch,
  Activity,
  Archive,
  ClipboardList,
} from "lucide-react";

export function BentoGrid() {
  const [activeCategory, setActiveCategory] = useState<"features" | "hosting" | "security">("features");

  return (
    <section id="architecture" className="border-t border-black/10 bg-[#F3F1EC] py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="text-center">
          <span className="inline-block rounded-full border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#0F766E]">
            Capabilities
          </span>
          <h2 className="mt-4 text-2xl font-semibold tracking-tight text-[#141413] sm:text-4xl">
            Powerful features without unnecessary complexity
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm sm:text-base text-[#57534E]">
            Whether you are launching a WordPress blog, managing client websites, or running production web apps, CloudDeck keeps everything organized.
          </p>
        </div>

        <div className="mt-8 flex justify-center">
          <div className="inline-flex flex-wrap justify-center rounded-xl border border-black/10 bg-white p-1.5 gap-1">
            {[
              { id: "features", label: "Highlights" },
              { id: "hosting", label: "Websites & Databases" },
              { id: "security", label: "Security & Ops" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveCategory(tab.id as typeof activeCategory)}
                className={`rounded-lg px-4 py-2 text-xs sm:text-sm font-medium transition-colors ${
                  activeCategory === tab.id
                    ? "bg-[#0F766E] text-white"
                    : "text-[#57534E] hover:text-[#141413]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-10">
          <AnimatePresence mode="wait">
            {activeCategory === "features" && (
              <motion.div
                key="features"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {[
                  {
                    icon: Database,
                    title: "Unified Database Studio",
                    desc: "Browse MySQL/MariaDB, PostgreSQL, and Redis keys in one place with inline CRUD, a visual DDL builder, and 1-click DB Clone.",
                    foot: "MySQL, Postgres & Redis",
                  },
                  {
                    icon: Cpu,
                    title: "Workers & .env Secrets Vault",
                    desc: "Run systemd background queue daemons per site and manage versioned .env secrets with instant 1-click rollback.",
                    foot: "Systemd workers + undo",
                  },
                  {
                    icon: Activity,
                    title: "Live Traffic & 60s Monitor",
                    desc: "Inspect live HTTP requests, pinpoint slow endpoints, and track uptime and SSL certificate health every 60 seconds.",
                    foot: "Real-time telemetry",
                  },
                  {
                    icon: GitBranch,
                    title: "Isolated Git Branch Previews",
                    desc: "Spin up isolated preview environments per Git branch with automatic HTTPS before merging to production.",
                    foot: "Per-branch preview URLs",
                  },
                  {
                    icon: Stethoscope,
                    title: "Site Doctor & Live SSE Logs",
                    desc: "Diagnoses Nginx, PHP, SSL, and database connectivity (DB Check), streams live SSE logs, and auto-fixes issues in 1 click.",
                    foot: "1-click self-healing",
                  },
                  {
                    icon: Zap,
                    title: "100% Free & Open Source",
                    desc: "Under 50 MB idle RAM on a $4/mo VPS. No per-server licenses, artificial limits, or surprise renewals.",
                    foot: "MIT licensed",
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <div key={card.title} className="deck-card p-6 flex flex-col justify-between">
                      <div>
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F766E]/10 text-[#0F766E]">
                          <Icon className="h-5 w-5" />
                        </div>
                        <h3 className="mt-4 text-base sm:text-lg font-semibold text-[#141413]">{card.title}</h3>
                        <p className="mt-2 text-xs sm:text-sm text-[#57534E] leading-relaxed">{card.desc}</p>
                      </div>
                      <div className="mt-5 flex items-center gap-1.5 text-xs text-[#059669] font-medium">
                        <CheckCircle className="h-4 w-4" />
                        <span>{card.foot}</span>
                      </div>
                    </div>
                  );
                })}
              </motion.div>
            )}

            {activeCategory === "hosting" && (
              <motion.div
                key="hosting"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {[
                  {
                    icon: Database,
                    title: "Unified DB Studio & Clone",
                    desc: "MySQL/MariaDB, PostgreSQL, and Redis Key Browser with inline CRUD, DDL builder, and 1-click DB Clone.",
                    foot: "Zero external DB clients",
                  },
                  {
                    icon: Globe,
                    title: "Multi-PHP, Node, Go & Rust",
                    desc: "Run PHP 8.1–8.4 side by side alongside Node.js, Python, Go, and Rust with automatic process supervision.",
                    foot: "Isolated bare-metal pools",
                  },
                  {
                    icon: Clock,
                    title: "Background Queue Daemons",
                    desc: "Managed systemd queue workers per site plus visual cron tasks with human-friendly presets and run-now testing.",
                    foot: "Auto-restarting workers",
                  },
                  {
                    icon: GitBranch,
                    title: "Branch Previews & File Editor",
                    desc: "Isolated Git branch preview environments, zero-downtime swaps, and an in-browser file & code editor.",
                    foot: "Instant release rollback",
                  },
                  {
                    icon: Mail,
                    title: "Mail & DNS Deliverability",
                    desc: "Host @yourdomain.com mailboxes with Roundcube and verify MX, SPF, DKIM, DMARC, and PTR records automatically.",
                    foot: "Deliverability checker",
                  },
                  {
                    icon: Layers,
                    title: "1-Click Docker Apps",
                    desc: "Deploy Ghost, n8n, Redis, or MinIO with automatic reverse proxying and zero port conflicts.",
                    foot: "Compose YAML ready",
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <div key={card.title} className="deck-card p-6 flex flex-col justify-between">
                      <div>
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F766E]/10 text-[#0F766E]">
                          <Icon className="h-5 w-5" />
                        </div>
                        <h3 className="mt-4 text-base sm:text-lg font-semibold text-[#141413]">{card.title}</h3>
                        <p className="mt-2 text-xs sm:text-sm text-[#57534E] leading-relaxed">{card.desc}</p>
                      </div>
                      <div className="mt-5 flex items-center gap-1.5 text-xs text-[#059669] font-medium">
                        <CheckCircle className="h-4 w-4" />
                        <span>{card.foot}</span>
                      </div>
                    </div>
                  );
                })}
              </motion.div>
            )}

            {activeCategory === "security" && (
              <motion.div
                key="security"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.2 }}
                className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {[
                  {
                    icon: Shield,
                    title: "Zero-Root Web Panel",
                    desc: "The web interface runs as an unprivileged user, isolated from root system operations.",
                    foot: "Sandboxed execution",
                  },
                  {
                    icon: Key,
                    title: "Versioned .env & Secrets Vault",
                    desc: "Store per-site environment secrets safely with full version history and 1-click rollback.",
                    foot: "Encrypted + 1-click undo",
                  },
                  {
                    icon: Archive,
                    title: "Selective .zip Restore & S3",
                    desc: "Restore individual files or databases from .zip archives with automated S3 off-site replication.",
                    foot: "Granular S3 backups",
                  },
                  {
                    icon: Server,
                    title: "Multi-Server Fleet Control",
                    desc: "Control Hetzner, DigitalOcean, AWS, and bare-metal nodes from one unified control plane.",
                    foot: "Live node heartbeats",
                  },
                  {
                    icon: ClipboardList,
                    title: "Immutable Audit Logs",
                    desc: "Track every panel login, .env change, deployment, and fleet action in a searchable audit trail.",
                    foot: "Full activity history",
                  },
                  {
                    icon: Lock,
                    title: "Firewall, Fail2ban & 2FA",
                    desc: "Blocks brute-force attackers automatically, manages UFW rules, and enforces TOTP 2FA.",
                    foot: "TOTP + IP banning",
                  },
                ].map((card) => {
                  const Icon = card.icon;
                  return (
                    <div key={card.title} className="deck-card p-6 flex flex-col justify-between">
                      <div>
                        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F766E]/10 text-[#0F766E]">
                          <Icon className="h-5 w-5" />
                        </div>
                        <h3 className="mt-4 text-base sm:text-lg font-semibold text-[#141413]">{card.title}</h3>
                        <p className="mt-2 text-xs sm:text-sm text-[#57534E] leading-relaxed">{card.desc}</p>
                      </div>
                      <div className="mt-5 flex items-center gap-1.5 text-xs text-[#059669] font-medium">
                        <CheckCircle className="h-4 w-4" />
                        <span>{card.foot}</span>
                      </div>
                    </div>
                  );
                })}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
