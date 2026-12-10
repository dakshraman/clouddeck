export function StackStrip() {
  const stack = [
    { title: "Runs on 1GB VPS", subtitle: "Under 50 MB idle RAM" },
    { title: "One-Click Apps", subtitle: "WordPress, Ghost & n8n" },
    { title: "Automatic Free SSL", subtitle: "Wildcard Let's Encrypt" },
    { title: "Multi-Language", subtitle: "PHP, Node, Python, Go, Rust" },
    { title: "Unified DB Studio", subtitle: "MySQL, Postgres, Redis & Clone" },
    { title: "Built-in Email & DNS", subtitle: "MX/SPF/DKIM/DMARC/PTR check" },
    { title: "Zero-Root Safety", subtitle: "Unprivileged web panel" },
    { title: "Works Everywhere", subtitle: "Linux, macOS & Windows" },
  ];

  return (
    <div className="border-y border-black/10 bg-[#F3F1EC] py-8">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {stack.map((item) => (
            <div
              key={item.title}
              className="rounded-xl border border-black/10 bg-white p-3.5"
            >
              <div className="text-xs sm:text-sm font-semibold text-[#141413]">{item.title}</div>
              <div className="text-[11px] text-[#57534E] mt-0.5">{item.subtitle}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
