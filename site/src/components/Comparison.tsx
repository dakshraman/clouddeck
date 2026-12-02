"use client";

import { Check } from "lucide-react";

export function Comparison() {
  const rows = [
    {
      feature: "Monthly License Cost",
      benefit: "Keep 100% of your earnings",
      clouddeck: "$0 Free & Open Source (MIT)",
      cpanel: "$30–$60+/mo per server",
      aapanel: "Freemium ($20/mo Pro)",
      coolify: "Free / $5/mo cloud",
    },
    {
      feature: "Server RAM Needed to Idle",
      benefit: "Host more sites on smaller servers",
      clouddeck: "< 50 MB (runs on $4 VPS)",
      cpanel: "1.5 – 2.0+ GB idle",
      aapanel: "500 – 800 MB idle",
      coolify: "500 MB – 1.0+ GB idle",
    },
    {
      feature: "Ease of Use & Interface",
      benefit: "No technical headaches",
      clouddeck: "Clean 1-click dashboard",
      cpanel: "Legacy 1990s menus",
      aapanel: "Nested configs",
      coolify: "Container-focused",
    },
    {
      feature: "Runtimes & Languages",
      benefit: "Run any modern stack",
      clouddeck: "PHP, Node, Python, Go, Rust",
      cpanel: "PHP / Apache",
      aapanel: "PHP / Node / Python",
      coolify: "Docker containers",
    },
    {
      feature: "Self-Healing Site Doctor",
      benefit: "Fixes errors automatically",
      clouddeck: "Built-in 1-click auto-fix",
      cpanel: "Manual debugging",
      aapanel: "None",
      coolify: "None",
    },
    {
      feature: "Works on Mac & Windows",
      benefit: "Develop locally before deploying",
      clouddeck: "Native WSL 2 & macOS suite",
      cpanel: "Linux only",
      aapanel: "Linux only",
      coolify: "Linux only",
    },
  ];

  return (
    <section id="comparison" className="border-t border-black/10 bg-[#FAF9F6] py-16 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="text-center">
          <span className="inline-block rounded-full border border-black/10 bg-white px-3 py-1 text-xs font-medium text-[#0F766E]">
            Comparison
          </span>
          <h2 className="mt-4 text-2xl font-semibold tracking-tight text-[#141413] sm:text-4xl">
            Why people are switching to CloudDeck
          </h2>
          <p className="mx-auto mt-3 max-w-2xl text-sm sm:text-base text-[#57534E]">
            Save hundreds of dollars every year while getting faster performance and simpler controls.
          </p>
        </div>

        <div className="mt-10 overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-black/10 bg-[#F3F1EC] text-[#57534E]">
                  <th className="py-4 px-4 sm:px-6 font-semibold text-[#141413]">Capability</th>
                  <th className="py-4 px-4 sm:px-6 font-semibold text-[#0F766E] bg-[#0F766E]/5">
                    <div className="flex items-center gap-2">
                      <img src="/assets/favicon.svg" alt="CloudDeck" className="h-4 w-4 rounded" />
                      <span>CloudDeck</span>
                    </div>
                  </th>
                  <th className="py-4 px-4 sm:px-6 font-medium">cPanel</th>
                  <th className="py-4 px-4 sm:px-6 font-medium">aaPanel</th>
                  <th className="py-4 px-4 sm:px-6 font-medium">Coolify</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-[#FAF9F6] transition-colors">
                    <td className="py-3.5 px-4 sm:px-6">
                      <div className="font-semibold text-[#141413]">{row.feature}</div>
                      <div className="text-[11px] text-[#57534E] mt-0.5">{row.benefit}</div>
                    </td>
                    <td className="py-3.5 px-4 sm:px-6 font-medium text-[#141413] bg-[#0F766E]/[0.03]">
                      <div className="flex items-center gap-2">
                        <Check className="h-4 w-4 shrink-0 text-[#059669]" />
                        <span>{row.clouddeck}</span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 sm:px-6 text-[#57534E]">{row.cpanel}</td>
                    <td className="py-3.5 px-4 sm:px-6 text-[#57534E]">{row.aapanel}</td>
                    <td className="py-3.5 px-4 sm:px-6 text-[#57534E]">{row.coolify}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
