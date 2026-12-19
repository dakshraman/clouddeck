import { Check } from "lucide-react";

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
    <section id="comparison" className="border-t border-black/10 bg-[#FAF9F6] py-16 sm:py-24">
      <div className="site-wrap">
        <div className="section-intro">
          <h2>Compare hosting panels</h2>
          <p>Explore differences in licensing, runtime support and local development. Check each provider for current plans and system requirements.</p>
        </div>

        <div className="mt-10 overflow-hidden rounded-2xl border border-black/10 bg-white shadow-sm">
          <div className="overflow-x-auto" role="region" aria-label="Hosting panel comparison" tabIndex={0}>
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead>
                <tr className="border-b border-black/10 bg-[#f1f3ed] text-[#475854]">
                  <th className="py-4 px-4 sm:px-6 font-semibold text-[#15332f]">Capability</th>
                  <th className="py-4 px-4 sm:px-6 font-semibold text-[#0F766E] bg-[#0F766E]/5">
                    <div className="flex items-center gap-2">
                      <img src="/assets/clouddeck-192.png" alt="" className="h-4 w-4 rounded" />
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
                    <td className="py-4 px-4 sm:px-6">
                      <div className="font-semibold text-[#15332f]">{row.feature}</div>
                      <div className="text-xs text-[#475854] mt-0.5">{row.benefit}</div>
                    </td>
                    <td className="py-4 px-4 sm:px-6 font-medium text-[#15332f] bg-[#0F766E]/[0.03]">
                      <div className="flex items-center gap-2">
                        <Check className="h-4 w-4 shrink-0 text-[#09695f]" />
                        <span>{row.clouddeck}</span>
                      </div>
                    </td>
                    <td className="py-4 px-4 sm:px-6 text-[#475854]">{row.cpanel}</td>
                    <td className="py-4 px-4 sm:px-6 text-[#475854]">{row.aapanel}</td>
                    <td className="py-4 px-4 sm:px-6 text-[#475854]">{row.coolify}</td>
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
