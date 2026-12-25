"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { spring, transition, useShouldReduceMotion } from "@animate-ui/react/utils/motion";
import { Installer, platforms, type Platform } from "./Installer";
import { ScrollReveal } from "./ScrollReveal";
import { handleTabListKeyDown } from "./tablist";

const options = {
  linux: [
    "Ubuntu 20.04–24.04 or Debian 11–12",
    "Use a fresh server with administrator access. The installer sets up Nginx, PHP-FPM, database services and panel HTTPS.",
  ],
  mac: [
    "macOS on Apple Silicon or Intel",
    "The installer uses Homebrew for local web services and sets up trusted HTTPS on your Mac.",
  ],
  win: [
    "Windows 10 or 11 with WSL 2",
    "The installer sets up WSL 2 and imports a local certificate authority into the Windows certificate store.",
  ],
};

export function InstallSection() {
  const [platform, setPlatform] = useState<Platform>("linux");
  const [requirements, description] = options[platform];
  const reduce = useShouldReduceMotion();

  return (
    <section id="install" className="border-t border-black/[0.06] bg-white py-20 sm:py-28">
      <div className="site-wrap grid items-start gap-10 lg:grid-cols-2 lg:gap-14">
        <ScrollReveal>
          <div>
            <h2 className="closing-title">Install CloudDeck</h2>
            <p className="mt-4 max-w-md leading-relaxed text-[#52525b]">
              Choose Linux for a hosted server or set up a local development environment on your computer.
            </p>
            <dl className="mt-8 max-w-md divide-y divide-black/[0.06] text-sm">
              {[
                ["Linux server memory", "512 MB minimum"],
                ["Architecture", "x86_64 or ARM64"],
                ["Panel permissions", "Unprivileged user"],
                ["License", "MIT"],
              ].map(([item, value]) => (
                <div key={item} className="flex justify-between gap-4 py-3.5">
                  <dt className="text-[#52525b]">{item}</dt>
                  <dd className="font-semibold text-[#111113]">{value}</dd>
                </div>
              ))}
            </dl>
          </div>
        </ScrollReveal>

        <ScrollReveal delay={0.08}>
          <div className="halo-card p-6 sm:p-8">
          <div
            role="tablist"
            aria-label="Installation platform"
            className="inline-flex flex-wrap gap-1 rounded-full border border-black/[0.08] bg-[#fafafc] p-1"
          >
            {(["linux", "mac", "win"] as const).map((key, idx, arr) => {
              const active = key === platform;
              return (
                <button
                  key={key}
                  id={`install-tab-${key}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls="install-tabpanel"
                  tabIndex={active ? 0 : -1}
                  onClick={() => setPlatform(key)}
                  onKeyDown={(e) =>
                    handleTabListKeyDown(e, arr, idx, setPlatform, "install-tab")
                  }
                  className={`relative rounded-full px-4 py-2 text-sm font-medium transition-colors ${
                    active ? "text-white" : "text-[#52525b] hover:text-[#111113]"
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="install-platform-pill"
                      transition={spring.selection}
                      className="absolute inset-0 rounded-full bg-[#111113]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="relative z-10">{platforms[key].name}</span>
                </button>
              );
            })}
          </div>

          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={platform}
              id="install-tabpanel"
              role="tabpanel"
              aria-labelledby={`install-tab-${platform}`}
              initial={{
                opacity: 0,
                y: reduce ? 0 : 6,
                filter: "blur(6px)",
              }}
              animate={{
                opacity: 1,
                y: 0,
                filter: "blur(0px)",
                transition: transition.panelIn,
              }}
              exit={{
                opacity: 0,
                y: reduce ? 0 : -4,
                filter: "blur(6px)",
                transition: transition.panelOut,
              }}
            >
              <h3 className="mt-6 text-lg font-bold text-[#111113]">{requirements}</h3>
              <p className="mt-3 leading-relaxed text-[#52525b]">{description}</p>
              <Installer platform={platform} />
            </motion.div>
          </AnimatePresence>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
