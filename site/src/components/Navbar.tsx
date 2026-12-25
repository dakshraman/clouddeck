"use client";

import { useRef, useState } from "react";
import { Menu, X, Github } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { transition, useShouldReduceMotion } from "@animate-ui/react/utils/motion";

const links = [
  ["Product tour", "#tour"],
  ["Features", "#architecture"],
  ["Compare", "#comparison"],
  ["Local development", "#local-dev"],
  ["FAQ", "#faq"],
] as const;

export function Navbar() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const reduce = useShouldReduceMotion();

  return (
    <header className="sticky top-3 z-50 px-4 sm:px-6 pointer-events-none">
      <nav
        className="mx-auto max-w-[1140px] pointer-events-auto relative"
        aria-label="Main"
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            setOpen(false);
            toggle.current?.focus();
          }
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}
      >
        <div className="flex h-14 items-center justify-between gap-3 rounded-full border border-white/15 bg-[#111113]/90 px-3 pl-4 text-white shadow-[0_14px_38px_-10px_rgba(17,17,19,0.45)] backdrop-blur-xl sm:h-16 sm:px-4 sm:pl-5">
          <a
            href="#top"
            onClick={() => setOpen(false)}
            className="flex items-center gap-2.5 text-base font-semibold tracking-tight text-white sm:text-lg"
          >
            <img
              src="/assets/clouddeck-192.png"
              width="28"
              height="28"
              alt=""
              className="rounded-lg"
            />
            <span>CloudDeck</span>
          </a>

          <div className="hidden lg:flex lg:items-center lg:gap-1 xl:gap-2">
            {links.map(([name, href]) => (
              <a
                key={href}
                href={href}
                className="rounded-full px-3.5 py-2 text-xs font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white xl:text-sm"
              >
                {name}
              </a>
            ))}
            <a
              className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white xl:text-sm"
              href="https://github.com/dakshraman/clouddeck"
            >
              <Github className="h-4 w-4" />
              <span>GitHub</span>
            </a>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="#install"
              onClick={() => setOpen(false)}
              className="inline-flex min-h-9 items-center justify-center rounded-full bg-white px-4 text-xs font-semibold text-[#111113] transition-transform hover:bg-white/90 active:scale-[0.97] sm:min-h-10 sm:px-5 sm:text-sm"
            >
              Install
            </a>
            <button
              type="button"
              ref={toggle}
              aria-label={open ? "Close menu" : "Open menu"}
              aria-expanded={open}
              aria-controls="navigation-links"
              onClick={() => setOpen(!open)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-white/90 hover:bg-white/10 lg:hidden"
            >
              {open ? <X /> : <Menu />}
            </button>
          </div>
        </div>

        <AnimatePresence>
          {open && (
            <motion.div
              id="navigation-links"
              initial={{
                opacity: 0,
                y: reduce ? 0 : -6,
                scale: reduce ? 1 : 0.98,
                filter: "blur(6px)",
              }}
              animate={{
                opacity: 1,
                y: 0,
                scale: 1,
                filter: "blur(0px)",
              }}
              exit={{
                opacity: 0,
                y: reduce ? 0 : -4,
                scale: reduce ? 1 : 0.98,
                filter: "blur(6px)",
              }}
              transition={transition.menu}
              onClick={() => setOpen(false)}
              className="mt-2 flex flex-col rounded-3xl border border-white/15 bg-[#111113]/95 p-3 text-sm font-medium text-white shadow-[0_20px_48px_-12px_rgba(17,17,19,0.55)] backdrop-blur-xl lg:hidden"
            >
              {links.map(([name, href]) => (
                <a
                  key={href}
                  href={href}
                  className="rounded-2xl px-4 py-3 text-white/85 transition-colors hover:bg-white/10 hover:text-white"
                >
                  {name}
                </a>
              ))}
              <a
                className="flex items-center gap-2 rounded-2xl px-4 py-3 text-white/85 transition-colors hover:bg-white/10 hover:text-white"
                href="https://github.com/dakshraman/clouddeck"
              >
                <Github className="h-4 w-4" />
                <span>GitHub</span>
              </a>
            </motion.div>
          )}
        </AnimatePresence>
      </nav>
    </header>
  );
}
