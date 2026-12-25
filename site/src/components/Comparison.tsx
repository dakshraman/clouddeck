import { Check } from "lucide-react";
import { ScrollReveal } from "./ScrollReveal";

export function Comparison() {
  const rows = [
    {
      feature: "Licensing",
      benefit: "Panel license",
      clouddeck: "$0 Free & Open Source (MIT)",
      cpanel: "Paid license",
      aapanel: "Free and paid plans",
      coolify: "Self-hosted or paid cloud",
    },
    {
      feature: "Memory planning",
      benefit: "Check your workload",
      clouddeck: "512 MB minimum for Linux",
      cpanel: "Check OS requirements",
      aapanel: "Depends on services",
      coolify: "Depends on containers",
    },
    {
      feature: "Interface",
      benefit: "Management interface",
      clouddeck: "Web dashboard",
      cpanel: "Hosting dashboard",
      aapanel: "Nested configs",
      coolify: "Container-focused",
    },
    {
      feature: "Runtimes",
      benefit: "Application support",
      clouddeck: "PHP, Node, Python, Go, Rust",
      cpanel: "PHP / Apache",
      aapanel: "PHP / Node / Python",
      coolify: "Docker containers",
    },
    {
      feature: "Site Doctor",
      benefit: "Diagnostics and repairs",
      clouddeck: "Built-in 1-click auto-fix",
      cpanel: "Manual debugging",
      aapanel: "None",
      coolify: "None",
    },
    {
      feature: "Local development",
      benefit: "Develop locally before deploying",
      clouddeck: "Native WSL 2 & macOS suite",
      cpanel: "Linux only",
      aapanel: "Linux only",
      coolify: "Linux only",
    },
  ];

  return (
    <section id="comparison" className="border-t border-black/[0.06] bg-white py-20 sm:py-28">
      <div className="site-wrap">
        <ScrollReveal>
          <div className="section-intro">
            <h2>Compare hosting panels</h2>
            <p>
              Explore differences in licensing, runtime support and local development. Check each provider for current plans and system requirements.
            </p>
          </div>
        </ScrollReveal>

        <ScrollReveal delay={0.08}>
          <div className="halo-card mt-12 overflow-hidden">
          <div className="overflow-x-auto" role="region" aria-label="Hosting panel comparison" tabIndex={0}>
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead>
                <tr className="border-b border-black/[0.06] bg-[#fafafc] text-[#52525b]">
                  <th className="px-4 py-4 font-semibold text-[#111113] sm:px-6">Capability</th>
                  <th className="bg-[#FF6B3D]/[0.06] px-4 py-4 font-semibold text-[#111113] sm:px-6">
                    <div className="flex items-center gap-2">
                      <img src="/assets/clouddeck-192.png" alt="" className="h-5 w-5 rounded-md" />
                      <span>CloudDeck</span>
                    </div>
                  </th>
                  <th className="px-4 py-4 font-medium sm:px-6">cPanel</th>
                  <th className="px-4 py-4 font-medium sm:px-6">aaPanel</th>
                  <th className="px-4 py-4 font-medium sm:px-6">Coolify</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/[0.05]">
                {rows.map((row, idx) => (
                  <tr key={idx} className="transition-colors hover:bg-[#fafafc]">
                    <td className="px-4 py-4 sm:px-6">
                      <div className="font-semibold text-[#111113]">{row.feature}</div>
                      <div className="mt-0.5 text-xs text-[#52525b]">{row.benefit}</div>
                    </td>
                    <td className="bg-[#FF6B3D]/[0.03] px-4 py-4 font-medium text-[#111113] sm:px-6">
                      <div className="flex items-center gap-2">
                        <Check className="h-4 w-4 shrink-0 text-[#FF6B3D]" />
                        <span>{row.clouddeck}</span>
                      </div>
                    </td>
                    <td className="px-4 py-4 text-[#52525b] sm:px-6">{row.cpanel}</td>
                    <td className="px-4 py-4 text-[#52525b] sm:px-6">{row.aapanel}</td>
                    <td className="px-4 py-4 text-[#52525b] sm:px-6">{row.coolify}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
