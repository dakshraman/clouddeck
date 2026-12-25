"use client";

import { useState } from "react";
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
  Zap,
  Stethoscope,
  Clock,
  CheckCircle,
  GitBranch,
  Activity,
  Archive,
  ClipboardList,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { spring, transition, useShouldReduceMotion } from "@animate-ui/react/utils/motion";
import { ScrollReveal } from "./ScrollReveal";
import { handleTabListKeyDown } from "./tablist";

const categories = {
  features: [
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
      title: "Open source",
      desc: "Install CloudDeck on your own servers without a per-server license fee.",
      foot: "MIT licensed",
    },
  ],
  hosting: [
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
  ],
  security: [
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
  ],
} as const;

export function BentoGrid() {
  const [activeCategory, setActiveCategory] = useState<"features" | "hosting" | "security">("features");
  const reduce = useShouldReduceMotion();
  const cards = categories[activeCategory];

  return (
    <section id="architecture" className="border-t border-black/[0.06] bg-[#fafafc] py-20 sm:py-28">
      <div className="site-wrap">
        <ScrollReveal>
          <div className="section-intro">
            <h2>What you can manage</h2>
            <p>From WordPress sites to background workers, choose the tools you need for each project.</p>
          </div>
        </ScrollReveal>

        <ScrollReveal delay={0.06}>
          <div className="mt-8 flex">
          <div
            role="tablist"
            aria-label="Feature categories"
            className="inline-flex flex-wrap justify-center gap-1 rounded-full border border-black/[0.08] bg-white p-1.5 shadow-sm"
          >
            {(
              [
                { id: "features", label: "Highlights" },
                { id: "hosting", label: "Websites & Databases" },
                { id: "security", label: "Security & Ops" },
              ] as const
            ).map((tab, idx, arr) => {
              const active = activeCategory === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`bento-tab-${tab.id}`}
                  role="tab"
                  aria-selected={active}
                  aria-controls="bento-tabpanel"
                  tabIndex={active ? 0 : -1}
                  type="button"
                  onClick={() => setActiveCategory(tab.id)}
                  onKeyDown={(e) =>
                    handleTabListKeyDown(
                      e,
                      arr.map((t) => t.id),
                      idx,
                      setActiveCategory,
                      "bento-tab"
                    )
                  }
                  className={`relative rounded-full px-4 py-2 text-xs font-medium transition-colors sm:text-sm ${
                    active ? "text-white" : "text-[#52525b] hover:text-[#111113]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="bento-active-pill"
                      transition={spring.selection}
                      className="absolute inset-0 rounded-full bg-[#111113]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>
          </div>
        </ScrollReveal>

        <ScrollReveal delay={0.1}>
          <div className="mt-10">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={activeCategory}
              id="bento-tabpanel"
              role="tabpanel"
              aria-labelledby={`bento-tab-${activeCategory}`}
              initial={{
                opacity: 0,
                y: reduce ? 0 : 8,
                filter: "blur(8px)",
              }}
              animate={{
                opacity: 1,
                y: 0,
                filter: "blur(0px)",
                transition: transition.panelIn,
              }}
              exit={{
                opacity: 0,
                y: reduce ? 0 : -6,
                filter: "blur(8px)",
                transition: transition.panelOut,
              }}
              className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3"
            >
              {cards.map((card) => {
                const Icon = card.icon;
                return (
                  <div key={card.title} className="halo-card flex flex-col justify-between p-7 sm:p-8">
                    <div>
                      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#111113] text-white">
                        <Icon className="h-5 w-5 text-[#FF8A5B]" />
                      </div>
                      <h3 className="mt-5 text-base font-bold text-[#111113] sm:text-lg">{card.title}</h3>
                      <p className="mt-2.5 text-xs leading-relaxed text-[#52525b] sm:text-sm">{card.desc}</p>
                    </div>
                    <div className="mt-6 flex items-center gap-2 text-xs font-medium text-[#52525b]">
                      <CheckCircle className="h-4 w-4 text-[#FF6B3D]" />
                      <span>{card.foot}</span>
                    </div>
                  </div>
                );
              })}
            </motion.div>
          </AnimatePresence>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
