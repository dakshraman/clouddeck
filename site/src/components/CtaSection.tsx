"use client";

import { useState } from "react";
import { Copy, Check, ArrowRight, Github } from "lucide-react";

export function CtaSection() {
  const [copied, setCopied] = useState(false);
  const installCommand = "curl -fsSL https://clouddeck.dakshraman.in/install.sh | sudo bash";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(installCommand);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section className="bg-[#FAF9F6] py-16 sm:py-24">
      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        <div className="rounded-2xl border border-black/10 bg-white p-6 text-center shadow-sm sm:p-12">
          <span className="inline-block rounded-full border border-black/10 bg-[#FAF9F6] px-3 py-1 text-xs font-medium text-[#0F766E]">
            Free &amp; Open Source
          </span>

          <h2 className="mt-5 text-2xl font-semibold tracking-tight sm:text-4xl text-[#141413]">
            Ready to take control of your websites?
          </h2>

          <p className="mx-auto mt-3 max-w-xl text-sm sm:text-base text-[#57534E] leading-relaxed">
            Install CloudDeck in under two minutes on Ubuntu or Debian, or try it on your Mac or Windows laptop.
          </p>

          <div className="mt-8 flex justify-center">
            <div className="flex w-full max-w-lg items-center justify-between gap-3 rounded-xl border border-black/10 bg-[#FAF9F6] px-4 py-2.5 text-xs sm:text-sm">
              <span className="truncate font-mono text-[#141413]">{installCommand}</span>
              <button
                type="button"
                onClick={handleCopy}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#57534E] hover:text-[#141413] transition-colors"
                aria-label="Copy installation command"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#059669]" />
                    <span className="text-[#059669]">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <a
              href="#install"
              className="flex items-center gap-2 rounded-xl bg-[#0F766E] px-6 py-2.5 text-xs sm:text-sm font-semibold text-white hover:bg-[#115E59] transition-colors"
            >
              <span>Read install guide</span>
              <ArrowRight className="h-4 w-4" />
            </a>

            <a
              href="https://github.com/dakshraman/clouddeck"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 rounded-xl border border-black/10 bg-white px-5 py-2.5 text-xs sm:text-sm font-medium text-[#141413] hover:bg-[#FAF9F6] transition-colors"
            >
              <Github className="h-4 w-4 text-[#57534E]" />
              <span>View on GitHub</span>
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
