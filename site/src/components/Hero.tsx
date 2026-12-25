"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Database,
  Globe,
  LockKeyhole,
  Mail,
  Server,
  Sparkles,
} from "lucide-react";
import { AnimatePresence, motion, useInView } from "motion/react";
import { spring, transition, useShouldReduceMotion } from "@animate-ui/react/utils/motion";
import { handleTabListKeyDown } from "./tablist";

type SpotlightTab = "websites" | "email" | "databases";

const spotlightTabs: {
  id: SpotlightTab;
  label: string;
  icon: typeof Globe;
  caption: string;
  items: {
    name: string;
    detail: string;
    badge: string;
    accent: string;
  }[];
  footerLabel: string;
  footerValue: string;
}[] = [
  {
    id: "websites",
    label: "Websites",
    icon: Globe,
    caption: "Bare-metal Nginx virtual hosts, isolated PHP-FPM sockets & systemd workers",
    items: [
      {
        name: "island.example",
        detail: "WordPress · PHP 8.4 FPM",
        badge: "Auto HTTPS",
        accent: "text-[#FFA07A] bg-[#FF6B3D]/20 border-[#FF8A5B]/35",
      },
      {
        name: "client-app.io",
        detail: "Next.js · Node.js 22",
        badge: "Systemd",
        accent: "text-emerald-300 bg-emerald-500/20 border-emerald-400/35",
      },
      {
        name: "api.rust-service.dev",
        detail: "Axum · Reverse proxy",
        badge: "TLS 1.3",
        accent: "text-[#E6C7FF] bg-[#C996F0]/20 border-[#C996F0]/35",
      },
    ],
    footerLabel: "Runtimes",
    footerValue: "PHP 8.1–8.4 · Node · Go · Rust",
  },
  {
    id: "email",
    label: "Email",
    icon: Mail,
    caption: "Postfix & Dovecot mailboxes with Roundcube webmail and DNS checks",
    items: [
      {
        name: "hello@island.example",
        detail: "Mailbox · Roundcube ready",
        badge: "IMAP / SMTP",
        accent: "text-[#FFA07A] bg-[#FF6B3D]/20 border-[#FF8A5B]/35",
      },
      {
        name: "DKIM & SPF",
        detail: "RSA-2048 signing · PowerDNS",
        badge: "Configured",
        accent: "text-emerald-300 bg-emerald-500/20 border-emerald-400/35",
      },
      {
        name: "DMARC & PTR",
        detail: "Deliverability check",
        badge: "Sample pass",
        accent: "text-[#FFADC6] bg-[#FF5D8F]/20 border-[#FF5D8F]/35",
      },
    ],
    footerLabel: "Mail stack",
    footerValue: "Postfix · Dovecot · SHA-512",
  },
  {
    id: "databases",
    label: "Databases",
    icon: Database,
    caption: "Unified browser studio for MySQL/MariaDB, PostgreSQL, and Redis",
    items: [
      {
        name: "app_prod",
        detail: "MariaDB · Inline CRUD & DDL",
        badge: "1-click Clone",
        accent: "text-[#FFA07A] bg-[#FF6B3D]/20 border-[#FF8A5B]/35",
      },
      {
        name: "analytics_pg",
        detail: "PostgreSQL · Visual schema",
        badge: "Local socket",
        accent: "text-[#E6C7FF] bg-[#C996F0]/20 border-[#C996F0]/35",
      },
      {
        name: "session_cache",
        detail: "Redis · Key & TTL browser",
        badge: "In-memory",
        accent: "text-emerald-300 bg-emerald-500/20 border-emerald-400/35",
      },
    ],
    footerLabel: "Studio",
    footerValue: "MariaDB · Postgres · Redis",
  },
];

export function Hero() {
  const sectionRef = useRef<HTMLElement>(null);
  const inView = useInView(sectionRef, { margin: "100px" });
  const reduce = useShouldReduceMotion();
  const [tabVisible, setTabVisible] = useState(true);
  const [activeTab, setActiveTab] = useState<SpotlightTab>("websites");

  useEffect(() => {
    const onVisibility = () => setTabVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  const pauseAmbient = reduce || !inView || !tabVisible;
  const current = spotlightTabs.find((t) => t.id === activeTab) || spotlightTabs[0];

  return (
    <section
      ref={sectionRef}
      id="top"
      aria-labelledby="home-title"
      className="silk-canvas -mt-20 pt-28 pb-16 sm:pt-36 sm:pb-24 lg:pt-40 lg:pb-28"
    >
      <div
        aria-hidden="true"
        className={`silk-sheen ${pauseAmbient ? "silk-sheen--paused" : ""}`}
      />

      <div className="site-wrap relative z-10 grid items-center gap-12 lg:grid-cols-[1.02fr_0.98fr] lg:gap-14">
        <div className="max-w-xl">
          <motion.div
            initial={{ opacity: 0, y: reduce ? 0 : 10, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ ...transition.reveal, duration: reduce ? 0.2 : 0.4 }}
            className="inline-flex items-center gap-2.5 rounded-full border border-white/15 bg-[#111113]/90 px-4 py-1.5 text-xs font-medium text-white shadow-[0_10px_28px_-6px_rgba(17,17,19,0.4)] backdrop-blur-md"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#FF8A5B]" />
            <span>Open-source Linux &amp; local hosting panel</span>
          </motion.div>

          <h1
            id="home-title"
            className="mt-6 text-[clamp(44px,6vw,78px)] font-bold leading-[1.02] tracking-[-0.045em] text-white drop-shadow-[0_4px_24px_rgba(120,24,42,0.2)]"
          >
            <motion.span
              className="block"
              initial={{ opacity: 0, y: reduce ? 0 : 18, filter: "blur(10px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ ...transition.reveal, duration: reduce ? 0.2 : 0.5, delay: reduce ? 0 : 0.05 }}
            >
              Your websites,
            </motion.span>
            <motion.span
              className="block"
              initial={{ opacity: 0, y: reduce ? 0 : 18, filter: "blur(10px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              transition={{ ...transition.reveal, duration: reduce ? 0.2 : 0.5, delay: reduce ? 0 : 0.14 }}
            >
              your server.
            </motion.span>
          </h1>

          <motion.p
            initial={{ opacity: 0, y: reduce ? 0 : 12, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ ...transition.reveal, duration: reduce ? 0.2 : 0.45, delay: reduce ? 0 : 0.22 }}
            className="mt-6 max-w-md text-base leading-relaxed text-white sm:text-lg"
          >
            CloudDeck is a free, open-source hosting panel. Publish a website, set up email
            and manage databases on your own Linux server.
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: reduce ? 0 : 10, filter: "blur(6px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            transition={{ ...transition.reveal, duration: reduce ? 0.2 : 0.45, delay: reduce ? 0 : 0.3 }}
            className="mt-8 flex flex-wrap items-center gap-3"
          >
            <a href="#install" className="pill-btn primary">
              Get started
              <ArrowRight className="h-4 w-4" />
            </a>
            <a href="#tour" className="pill-btn glass">
              Take a tour
            </a>
          </motion.div>
        </div>

        <motion.div
          initial={{ opacity: 0, y: reduce ? 0 : 18, scale: reduce ? 1 : 0.98, filter: "blur(10px)" }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
          transition={{ ...transition.reveal, duration: reduce ? 0.2 : 0.55, delay: reduce ? 0 : 0.18 }}
          className="relative mx-auto w-full max-w-[540px] lg:ml-auto"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-4 rounded-[36px] bg-gradient-to-tr from-[#FF6B3D]/30 via-[#FF5D8F]/20 to-[#C996F0]/30 blur-2xl"
          />

          <motion.div
            layout
            transition={transition.panelHeight}
            className="relative overflow-hidden rounded-[28px] border border-white/15 bg-[#111113]/95 p-5 text-white shadow-[0_32px_72px_-16px_rgba(17,17,19,0.65)] backdrop-blur-xl sm:p-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/10">
                  <Server className="h-4 w-4 text-[#FF8A5B]" />
                </div>
                <div>
                  <div className="text-xs font-semibold tracking-tight text-white">
                    CloudDeck Panel
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Interactive sample preview
                  </div>
                </div>
              </div>

              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-[11px] font-medium text-zinc-200">
                <LockKeyhole className="h-3 w-3 text-[#FF8A5B]" />
                <span>Zero-root · 512 MB+</span>
              </span>
            </div>

            <div
              role="tablist"
              aria-label="CloudDeck spotlight preview"
              className="mt-4 grid grid-cols-3 gap-1.5 rounded-full border border-white/10 bg-[#1B1B20] p-1"
            >
              {spotlightTabs.map(({ id, icon: Icon, label }, idx) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    id={`hero-tab-${id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls="hero-tabpanel"
                    tabIndex={active ? 0 : -1}
                    onClick={() => setActiveTab(id)}
                    onKeyDown={(e) =>
                      handleTabListKeyDown(
                        e,
                        spotlightTabs.map((t) => t.id),
                        idx,
                        setActiveTab,
                        "hero-tab"
                      )
                    }
                    className={`relative flex min-h-10 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold transition-colors ${
                      active ? "text-[#111113]" : "text-zinc-300 hover:text-white"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="hero-spotlight-pill"
                        transition={spring.selection}
                        className="absolute inset-0 rounded-full bg-white shadow-sm"
                        aria-hidden="true"
                      />
                    )}
                    <Icon className="relative z-10 h-3.5 w-3.5 shrink-0" />
                    <span className="relative z-10 truncate">{label}</span>
                  </button>
                );
              })}
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={current.id}
                id="hero-tabpanel"
                role="tabpanel"
                aria-labelledby={`hero-tab-${current.id}`}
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
                className="mt-4"
              >
                <p className="text-xs leading-relaxed text-zinc-300">
                  {current.caption}
                </p>

                <div className="mt-3.5 space-y-2.5">
                  {current.items.map((item) => (
                    <div
                      key={item.name}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#1B1B20] px-3.5 py-3"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-white sm:text-sm">
                          {item.name}
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-400">
                          {item.detail}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${item.accent}`}
                      >
                        {item.badge}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3.5 text-[11px]">
                  <span className="text-zinc-400">{current.footerLabel}</span>
                  <span className="font-medium text-zinc-100">{current.footerValue}</span>
                </div>
              </motion.div>
            </AnimatePresence>
          </motion.div>
        </motion.div>
      </div>
    </section>
  );
}
