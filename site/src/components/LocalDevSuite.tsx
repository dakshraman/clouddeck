"use client";

import { useState } from "react";
import { Copy, Check, Apple, Laptop, ShieldCheck, FolderSync, Zap } from "lucide-react";

export function LocalDevSuite() {
  const [copiedWin, setCopiedWin] = useState(false);
  const [copiedMac, setCopiedMac] = useState(false);

  const winCmd = "irm https://clouddeck.dakshraman.in/install.ps1 | iex";
  const macCmd = "curl -fsSL https://clouddeck.dakshraman.in/install.sh | bash";

  const copyWin = async () => {
    try {
      await navigator.clipboard.writeText(winCmd);
      setCopiedWin(true);
      setTimeout(() => setCopiedWin(false), 2000);
    } catch {
      setCopiedWin(false);
    }
  };

  const copyMac = async () => {
    try {
      await navigator.clipboard.writeText(macCmd);
      setCopiedMac(true);
      setTimeout(() => setCopiedMac(false), 2000);
    } catch {
      setCopiedMac(false);
    }
  };

  return (
    <section id="local-dev" className="border-t border-black/10 bg-[#F3F1EC] py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="text-center">
          <span className="inline-block rounded-full border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#0F766E]">
            Local Workstation
          </span>
          <h2 className="mt-4 text-2xl font-semibold tracking-tight text-[#141413] sm:text-4xl">
            Develop locally on Mac or Windows
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm sm:text-base text-[#57534E]">
            Replace clunky tools like XAMPP or MAMP. Run CloudDeck on your laptop with real Nginx speed and trusted HTTPS on <code className="text-[#141413] font-mono">*.local</code> domains.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="deck-card p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0F766E]/10 text-[#0F766E]">
                    <Laptop className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-semibold text-[#141413]">Windows 10 &amp; 11</h3>
                    <p className="text-xs text-[#57534E]">Fast local hosting via WSL 2</p>
                  </div>
                </div>
                <span className="rounded-md border border-black/10 bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#57534E]">
                  PowerShell
                </span>
              </div>

              <ul className="mt-6 space-y-3 text-xs sm:text-sm text-[#57534E]">
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#059669] mt-0.5" />
                  <span>
                    <strong className="text-[#141413] font-medium">Trusted Local HTTPS:</strong> Automatically adds the local CA certificate to Windows so browsers show a green padlock.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <FolderSync className="h-4 w-4 shrink-0 text-[#0F766E] mt-0.5" />
                  <span>
                    <strong className="text-[#141413] font-medium">Use Any Editor:</strong> Edit your sites directly in VS Code, Cursor, or PhpStorm with instant reloads.
                  </span>
                </li>
              </ul>
            </div>

            <div className="mt-6 pt-5 border-t border-black/10">
              <span className="text-xs text-[#57534E] block mb-2 font-medium">Windows PowerShell install:</span>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-black/10 bg-[#FAF9F6] px-3.5 py-2.5">
                <span className="font-mono text-xs text-[#141413] truncate">{winCmd}</span>
                <button
                  type="button"
                  onClick={copyWin}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-black/10 bg-white px-2.5 py-1 text-xs font-medium text-[#57534E] hover:text-[#141413] transition-colors"
                >
                  {copiedWin ? (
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
          </div>

          <div className="deck-card p-6 sm:p-8 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#D97706]/10 text-[#D97706]">
                    <Apple className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-semibold text-[#141413]">macOS</h3>
                    <p className="text-xs text-[#57534E]">Apple Silicon &amp; Intel</p>
                  </div>
                </div>
                <span className="rounded-md border border-black/10 bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#57534E]">
                  Zsh / Bash
                </span>
              </div>

              <ul className="mt-6 space-y-3 text-xs sm:text-sm text-[#57534E]">
                <li className="flex items-start gap-2.5">
                  <ShieldCheck className="h-4 w-4 shrink-0 text-[#059669] mt-0.5" />
                  <span>
                    <strong className="text-[#141413] font-medium">Trusted Mac Keychain SSL:</strong> Configures HTTPS automatically for Safari, Chrome, and Arc.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Zap className="h-4 w-4 shrink-0 text-[#D97706] mt-0.5" />
                  <span>
                    <strong className="text-[#141413] font-medium">Zero VM Overhead:</strong> Native Homebrew Nginx, MariaDB, and PHP without draining battery.
                  </span>
                </li>
              </ul>
            </div>

            <div className="mt-6 pt-5 border-t border-black/10">
              <span className="text-xs text-[#57534E] block mb-2 font-medium">macOS install:</span>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-black/10 bg-[#FAF9F6] px-3.5 py-2.5">
                <span className="font-mono text-xs text-[#141413] truncate">{macCmd}</span>
                <button
                  type="button"
                  onClick={copyMac}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-black/10 bg-white px-2.5 py-1 text-xs font-medium text-[#57534E] hover:text-[#141413] transition-colors"
                >
                  {copiedMac ? (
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
          </div>
        </div>
      </div>
    </section>
  );
}
