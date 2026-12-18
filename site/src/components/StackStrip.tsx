import { PanelsTopLeft, Database, LockKeyhole, Laptop } from "lucide-react";

const features = [
  { icon: PanelsTopLeft, name: "One-click installs", detail: "WordPress, Ghost and n8n", href: "#tour" },
  { icon: Database, name: "Database studio", detail: "MySQL, PostgreSQL and Redis", href: "#architecture" },
  { icon: LockKeyhole, name: "Automatic HTTPS", detail: "Free Let’s Encrypt certificates", href: "#architecture" },
  { icon: Laptop, name: "Local development", detail: "Build on macOS or Windows", href: "#local-dev" },
];

export function StackStrip() {
  return (
    <div className="border-y border-black/10 bg-[#f1f3ed]">
      <div className="site-wrap grid grid-cols-2 gap-x-4 gap-y-8 py-8 lg:grid-cols-4 lg:py-10">
        {features.map(({icon: Icon, name, detail, href}) => (
          <a key={name} href={href} className="group flex flex-col gap-2 xl:flex-row xl:gap-3">
            <Icon className="mt-1 shrink-0 text-[#475854]" />
            <div>
              <h2 className="text-sm font-semibold group-hover:underline sm:text-base">{name}</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#475854] sm:text-sm">{detail}</p>
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}
