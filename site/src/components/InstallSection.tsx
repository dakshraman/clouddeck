"use client";

import { useState } from "react";
import { Copy, Check, Server, Laptop, Apple, CheckCircle2 } from "lucide-react";

export function InstallSection() {
  const [platform, setPlatform] = useState<"linux" | "mac" | "win">("linux");
  const [copied, setCopied] = useState(false);

  const commands = {
    linux: {
      label: "Linux Server (Ubuntu 20.04–24.04, Debian 11/12)",
      cmd: "curl -fsSL https://clouddeck.dakshraman.in/install.sh | sudo bash",
      note: "Installs Nginx, PHP-FPM, MariaDB/PostgreSQL, and configures panel SSL automatically.",
    },
    mac: {
      label: "macOS (Apple Silicon & Intel)",
      cmd: "curl -fsSL https://clouddeck.dakshraman.in/install.sh | bash",
      note: "Uses Homebrew to set up native Nginx, PHP, and trusted local HTTPS.",
    },
    win: {
      label: "Windows 10 & 11 (WSL 2)",
      cmd: "irm https://clouddeck.dakshraman.in/install.ps1 | iex",
      note: "Configures WSL 2 and imports the local Root CA into Windows Certificate Store.",
    },
  };

  const active = commands[platform];

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(active.cmd);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section id="install" className="border-t border-black/10 bg-[#FAF9F6] py-16 sm:py-24">
      <div className="mx-auto max-w-4xl px-4 sm:px-6">
        <div className="text-center">
          <span className="inline-block rounded-full border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#0F766E]">
            Universal Installer
          </span>
          <h2 className="mt-4 text-2xl font-semibold tracking-tight text-[#141413] sm:text-4xl">
            Single installer. Automatic platform detection
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm sm:text-base text-[#57534E]">
            Detects Linux, macOS, or Windows WSL 2, configures your web stack, and sets up SSL certificates.
          </p>
        </div>

        {/* Platform Selector */}
        <div className="mt-8 flex justify-center">
          <div className="inline-flex flex-wrap justify-center rounded-xl border border-black/10 bg-white p-1.5 gap-1">
            {[
              { id: "linux", label: "Linux Server", icon: Server },
              { id: "mac", label: "macOS", icon: Apple },
              { id: "win", label: "Windows (WSL 2)", icon: Laptop },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = platform === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setPlatform(item.id as typeof platform)}
                  className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium transition-colors ${
                    isActive
                      ? "bg-[#0F766E] text-white"
                      : "text-[#57534E] hover:text-[#141413]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Clean Light-Mode Install Card */}
        <div className="mt-6 rounded-2xl border border-black/10 bg-white p-6 sm:p-8 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-black/10">
            <span className="text-xs font-semibold text-[#141413]">{active.label}</span>
            <span className="text-xs font-medium text-[#0F766E]">Ready in ~2 minutes</span>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-black/10 bg-[#FAF9F6] px-4 py-3">
            <code className="font-mono text-xs sm:text-sm text-[#141413] truncate">{active.cmd}</code>
            <button
              type="button"
              onClick={copyCommand}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#F3F1EC] transition-colors"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#059669]" />
                  <span className="text-[#059669]">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#57534E]" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>

          <p className="mt-3 flex items-center gap-2 text-xs text-[#57534E]">
            <CheckCircle2 className="h-4 w-4 text-[#059669] shrink-0" />
            <span>{active.note}</span>
          </p>
        </div>

        {/* Specs Row */}
        <div className="mt-6 grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: "Min Memory", value: "512 MB RAM", sub: "Low-footprint ready" },
            { label: "Supported OS", value: "Ubuntu & Debian", sub: "x86_64 & arm64" },
            { label: "Web Security", value: "Zero-Root", sub: "Unprivileged UI" },
            { label: "License", value: "MIT License", sub: "100% Free & Open Source" },
          ].map((spec) => (
            <div key={spec.label} className="rounded-xl border border-black/10 bg-white p-4 text-center">
              <div className="text-[11px] text-[#57534E]">{spec.label}</div>
              <div className="mt-1 text-sm font-semibold text-[#141413]">{spec.value}</div>
              <div className="mt-0.5 text-[11px] text-[#0F766E]">{spec.sub}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
