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
              { id: "security", label: "Security" },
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
                    icon: Globe,
                    title: "1-Click Website Creation",
                    desc: "Add a domain, choose WordPress, PHP, Node.js, or Rust, and launch with automatic HTTPS.",
                    foot: "Automatic SSL included",
                  },
                  {
                    icon: Cpu,
                    title: "Runs on a $4/mo VPS",
                    desc: "Unlike bulky panels that consume 1.5 GB of RAM idling, CloudDeck uses under 50 MB.",
                    foot: "Ultra-lightweight engine",
                  },
                  {
                    icon: Zap,
                    title: "100% Free & Open Source",
                    desc: "No per-server licenses, artificial limits, or surprise renewals. Full features out of the box.",
                    foot: "MIT licensed",
                  },
                  {
                    icon: Stethoscope,
                    title: "Automated Site Doctor",
                    desc: "Diagnoses configuration issues across Nginx, PHP, SSL, and databases and fixes them in one click.",
                    foot: "1-click self-healing",
                  },
                  {
                    icon: Server,
                    title: "Works on Mac & Windows",
                    desc: "Replace XAMPP or MAMP with genuine Nginx parity on macOS and Windows WSL 2.",
                    foot: "Linux, macOS & Windows",
                  },
                  {
                    icon: FileCode,
                    title: "In-Browser File Manager",
                    desc: "Upload files, edit code, extract archives, and manage permissions without separate FTP tools.",
                    foot: "Built-in code editor",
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
                    icon: Zap,
                    title: "Multi-PHP Coexistence",
                    desc: "Run PHP 8.1, 8.2, 8.3, and 8.4 side by side and switch versions per website.",
                    foot: "Isolated PHP-FPM pools",
                  },
                  {
                    icon: Database,
                    title: "MariaDB & PostgreSQL",
                    desc: "Create databases and users in one click, with phpMyAdmin for MySQL and Adminer for PostgreSQL.",
                    foot: "Web viewers included",
                  },
                  {
                    icon: Mail,
                    title: "Custom Domain Email",
                    desc: "Host @yourdomain.com mailboxes with Roundcube webmail, Rspamd anti-spam, and automatic DKIM.",
                    foot: "DKIM & SPF automated",
                  },
                  {
                    icon: Clock,
                    title: "Visual Scheduled Tasks",
                    desc: "Create cron jobs with human-friendly presets and test them anytime with one click.",
                    foot: "Run-now testing",
                  },
                  {
                    icon: Layers,
                    title: "1-Click Docker Apps",
                    desc: "Deploy Ghost, n8n, Redis, or MinIO with automatic reverse proxying.",
                    foot: "Zero port conflicts",
                  },
                  {
                    icon: Server,
                    title: "Node.js, Go, Python & Rust",
                    desc: "Run modern compiled binaries and app servers with automatic process supervision.",
                    foot: "Always-on restarts",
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
                    icon: Lock,
                    title: "Firewall & Fail2ban",
                    desc: "Automatically blocks brute-force attackers and lets you manage UFW rules visually.",
                    foot: "Automated IP banning",
                  },
                  {
                    icon: Key,
                    title: "Two-Factor Authentication",
                    desc: "Protect your panel login with standard TOTP authenticator apps and backup recovery codes.",
                    foot: "TOTP + recovery keys",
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
