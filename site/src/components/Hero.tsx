"use client";

import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ArrowRight,
  Globe,
  ShieldCheck,
  Database,
  Mail,
  Activity,
  Lock,
  CheckCircle2,
  Server,
} from "lucide-react";

export function Hero() {
  const [activeTab, setActiveTab] = useState<"overview" | "sites" | "data" | "security">("overview");

  return (
    <section id="top" className="relative pt-10 pb-16 sm:pt-16 sm:pb-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Quiet Context Pill */}
        <div className="flex justify-center">
          <a
            href="#tour"
            className="inline-flex items-center gap-2 rounded-full border border-black/10 bg-white px-3.5 py-1 text-xs font-medium text-[#57534E] hover:border-[#0F766E]/40 hover:text-[#141413] transition-colors"
          >
            <span className="h-2 w-2 rounded-full bg-[#059669]" />
            <span className="font-medium text-[#141413]">Free &amp; open source</span>
            <span className="text-black/20">•</span>
            <span>Self-host websites, databases, and email</span>
          </a>
        </div>

        {/* Hero Headline & Lead */}
        <div className="mt-6 text-center max-w-3xl mx-auto">
          <h1 className="text-3xl font-semibold tracking-tight text-[#141413] sm:text-5xl sm:leading-[1.14]">
            Host every website and app{" "}
            <span className="text-[#0F766E]">without server headaches</span>
          </h1>

          <p className="mt-4 text-base sm:text-lg text-[#57534E] leading-relaxed">
            CloudDeck is a fast, visual control panel for WordPress, PHP, Node.js, Rust, databases, and business email. Keep full ownership of your server while saving on monthly hosting fees.
          </p>
        </div>

        {/* Primary & Secondary Actions */}
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <motion.a
            whileTap={{ scale: 0.98 }}
            href="#install"
            className="flex items-center gap-2 rounded-xl bg-[#0F766E] px-6 py-3 text-sm font-semibold text-white hover:bg-[#115E59] transition-colors"
          >
            <span>Get started free</span>
            <ArrowRight className="h-4 w-4" />
          </motion.a>

          <motion.a
            whileTap={{ scale: 0.98 }}
            href="#tour"
            className="flex items-center gap-2 rounded-xl border border-black/10 bg-white px-5 py-3 text-sm font-medium text-[#141413] hover:bg-[#F3F1EC] transition-colors"
          >
            <span>Explore features</span>
          </motion.a>
        </div>

        {/* Clean Product Dashboard Preview */}
        <div className="mt-12 rounded-2xl border border-black/10 bg-white shadow-sm overflow-hidden">
          {/* Window Header */}
          <div className="flex flex-wrap items-center justify-between border-b border-black/10 bg-[#F3F1EC] px-4 py-2.5 sm:px-5 gap-3">
            <div className="flex items-center gap-2.5 text-xs text-[#57534E]">
              <Server className="h-3.5 w-3.5 text-[#0F766E]" />
              <span className="font-semibold text-[#141413]">Production Server</span>
              <span className="text-black/25">•</span>
              <span>Ubuntu 24.04 LTS</span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#059669]/10 px-2.5 py-0.5 font-medium text-[#059669]">
                <Lock className="h-3 w-3" />
                <span>HTTPS &amp; 2FA Protected</span>
              </span>
            </div>
          </div>

          {/* Summary Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-black/10 border-b border-black/10 bg-[#FAF9F6] text-xs">
            <div className="p-3.5 sm:px-5">
              <div className="text-[#57534E]">Panel memory</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-base font-semibold text-[#141413] tabular-nums">46.8 MB</span>
                <span className="text-[#059669] font-medium">Lightweight</span>
              </div>
            </div>
            <div className="p-3.5 sm:px-5">
              <div className="text-[#57534E]">Active websites</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-base font-semibold text-[#141413] tabular-nums">14</span>
                <span className="text-[#0F766E] font-medium">All online</span>
              </div>
            </div>
            <div className="p-3.5 sm:px-5">
              <div className="text-[#57534E]">Security score</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-base font-semibold text-[#059669] tabular-nums">95 / 100</span>
                <span className="text-[#57534E]">Grade A+</span>
              </div>
            </div>
            <div className="p-3.5 sm:px-5">
              <div className="text-[#57534E]">SSL certificates</div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="font-mono text-base font-semibold text-[#141413] tabular-nums">Auto-renewed</span>
              </div>
            </div>
          </div>

          {/* Dashboard Tabs */}
          <div className="flex border-b border-black/10 bg-white px-4 gap-2 overflow-x-auto">
            {[
              { id: "overview", label: "Overview", icon: Activity },
              { id: "sites", label: "Websites", icon: Globe },
              { id: "data", label: "Databases & Mail", icon: Database },
              { id: "security", label: "Security", icon: ShieldCheck },
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id as typeof activeTab)}
                  className={`flex items-center gap-2 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors ${
                    isActive
                      ? "border-[#0F766E] text-[#0F766E]"
                      : "border-transparent text-[#57534E] hover:text-[#141413]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Tab Content */}
          <div className="p-5 min-h-[210px] bg-white">
            <AnimatePresence mode="wait">
              {activeTab === "overview" && (
                <motion.div
                  key="overview"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="grid grid-cols-1 md:grid-cols-2 gap-4"
                >
                  <div className="rounded-xl border border-black/10 bg-[#FAF9F6] p-4">
                    <div className="text-xs font-semibold text-[#141413] mb-3">Managed Services</div>
                    <div className="space-y-2 text-xs">
                      {[
                        { name: "Nginx & Slow-Endpoint Inspector", status: "Running" },
                        { name: "PHP 8.1–8.4 & Queue Workers", status: "Running" },
                        { name: "MariaDB, PostgreSQL & Redis", status: "Running" },
                        { name: "60s Uptime & SSL Monitor", status: "Healthy" },
                      ].map((svc) => (
                        <div key={svc.name} className="flex items-center justify-between py-1">
                          <span className="text-[#57534E]">{svc.name}</span>
                          <span className="inline-flex items-center gap-1.5 font-medium text-[#059669]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#059669]" />
                            {svc.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-black/10 bg-[#FAF9F6] p-4 flex flex-col justify-between">
                    <div>
                      <div className="text-xs font-semibold text-[#141413] mb-2">Built for everyday clarity</div>
                      <p className="text-xs text-[#57534E] leading-relaxed">
                        Add domains, launch WordPress or Node.js apps, create mailboxes, and inspect database tables from one calm interface—without editing server config files.
                      </p>
                    </div>
                    <div className="mt-4 pt-3 border-t border-black/10 flex items-center justify-between text-xs">
                      <span className="text-[#57534E]">Runs on 1GB VPS</span>
                      <span className="font-semibold text-[#0F766E]">$0 license fee</span>
                    </div>
                  </div>
                </motion.div>
              )}

              {activeTab === "sites" && (
                <motion.div
                  key="sites"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-2 text-xs"
                >
                  {[
                    { domain: "company-blog.com", runtime: "WordPress • PHP 8.4", ssl: "Auto SSL" },
                    { domain: "shop.brand.io", runtime: "Next.js • Node 22", ssl: "Wildcard SSL" },
                    { domain: "api.service.net", runtime: "Rust • Axum", ssl: "Auto SSL" },
                  ].map((site) => (
                    <div
                      key={site.domain}
                      className="flex items-center justify-between rounded-lg border border-black/10 bg-[#FAF9F6] px-3.5 py-2.5"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="h-2 w-2 rounded-full bg-[#059669]" />
                        <span className="font-medium text-[#141413]">{site.domain}</span>
                      </div>
                      <span className="text-[#57534E] hidden sm:inline">{site.runtime}</span>
                      <span className="inline-flex items-center gap-1 font-medium text-[#059669]">
                        <Lock className="h-3 w-3" />
                        {site.ssl}
                      </span>
                    </div>
                  ))}
                </motion.div>
              )}

              {activeTab === "data" && (
                <motion.div
                  key="data"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs"
                >
                  <div className="rounded-xl border border-black/10 bg-[#FAF9F6] p-3.5">
                    <div className="font-semibold text-[#141413]">Unified Database Studio</div>
                    <p className="mt-1 text-[#57534E]">MySQL/MariaDB, PostgreSQL &amp; Redis key browser with inline CRUD, DDL builder, and 1-click DB clone.</p>
                  </div>
                  <div className="rounded-xl border border-black/10 bg-[#FAF9F6] p-3.5">
                    <div className="font-semibold text-[#141413]">Workers &amp; .env Secrets Vault</div>
                    <p className="mt-1 text-[#57534E]">Managed systemd queue daemons per site plus versioned .env secrets with 1-click rollback.</p>
                  </div>
                  <div className="rounded-xl border border-black/10 bg-[#FAF9F6] p-3.5">
                    <div className="font-semibold text-[#141413]">Mail &amp; DNS Deliverability</div>
                    <p className="mt-1 text-[#57534E]">@yourdomain.com mailboxes, Roundcube, and automated MX/SPF/DKIM/DMARC/PTR checks.</p>
                  </div>
                </motion.div>
              )}

              {activeTab === "security" && (
                <motion.div
                  key="security"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.18 }}
                  className="space-y-2.5 text-xs"
                >
                  {[
                    "Zero-root web panel (unprivileged user) & immutable Audit Logs",
                    "1-click Security Auto-Fix, Site Doctor DB Check & posture scoring",
                    "Automated UFW firewall, Fail2ban & Two-Factor Authentication",
                    "Selective .zip backup restore with automated S3 replication",
                  ].map((item) => (
                    <div key={item} className="flex items-center gap-2.5 rounded-lg border border-black/10 bg-[#FAF9F6] px-3.5 py-2.5">
                      <CheckCircle2 className="h-4 w-4 text-[#059669] shrink-0" />
                      <span className="text-[#141413] font-medium">{item}</span>
                    </div>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
}
