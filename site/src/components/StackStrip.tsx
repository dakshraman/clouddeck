import { PanelsTopLeft, Database, LockKeyhole, Laptop } from "lucide-react";
import { ScrollReveal } from "./ScrollReveal";

const features = [
  { icon: PanelsTopLeft, name: "One-click installs", detail: "WordPress, Ghost and n8n", href: "#tour" },
  { icon: Database, name: "Database studio", detail: "MySQL, PostgreSQL and Redis", href: "#architecture" },
  { icon: LockKeyhole, name: "Automatic HTTPS", detail: "Free Let’s Encrypt certificates", href: "#architecture" },
  { icon: Laptop, name: "Local development", detail: "Build on macOS or Windows", href: "#local-dev" },
];

export function StackStrip() {
  return (
    <div className="border-b border-black/[0.06] bg-white">
      <div className="site-wrap grid grid-cols-2 gap-x-6 gap-y-8 py-10 lg:grid-cols-4 lg:py-12">
        {features.map(({ icon: Icon, name, detail, href }, idx) => (
          <ScrollReveal key={name} delay={idx * 0.05} y={14}>
            <a
              href={href}
              className="group flex flex-col gap-3 rounded-2xl p-2 transition-colors hover:bg-[#fafafc] xl:flex-row xl:items-start xl:gap-3.5"
            >
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#111113] text-white transition-transform duration-200 group-hover:scale-105">
                <Icon className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[#111113] group-hover:underline sm:text-base">
                  {name}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#52525b] sm:text-sm">
                  {detail}
                </p>
              </div>
            </a>
          </ScrollReveal>
        ))}
      </div>
    </div>
  );
}
