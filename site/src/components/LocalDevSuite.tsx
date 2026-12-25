import { Apple, Laptop } from "lucide-react";
import { Installer } from "./Installer";
import { ScrollReveal } from "./ScrollReveal";

export function LocalDevSuite() {
  return (
    <section id="local-dev" className="border-t border-black/[0.06] bg-[#fafafc] py-20 sm:py-28">
      <div className="site-wrap">
        <ScrollReveal>
          <div className="section-intro">
            <h2>Build on your laptop</h2>
            <p>Test sites on local domains with Nginx and trusted HTTPS before publishing them on your server.</p>
          </div>
        </ScrollReveal>
        <div className="mt-12 grid gap-6 md:grid-cols-2">
          {[
            {
              platform: "win",
              icon: Laptop,
              name: "Windows 10 and 11",
              description:
                "Run the web stack in WSL 2. Edit files in VS Code, Cursor or PhpStorm and use the local certificate authority in Windows.",
            },
            {
              platform: "mac",
              icon: Apple,
              name: "macOS",
              description:
                "Use Homebrew to run Nginx, MariaDB (or your existing MySQL) and PHP on Apple Silicon or Intel. Trust local certificates in your Mac’s keychain.",
            },
          ].map(({ platform, icon: Icon, name, description }, idx) => (
            <ScrollReveal key={platform} delay={idx * 0.08}>
              <article className="halo-card flex h-full flex-col p-7 sm:p-9">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#111113] text-white">
                    <Icon className="h-5 w-5 text-[#FF8A5B]" />
                  </div>
                  <h3 className="text-xl font-bold text-[#111113]">{name}</h3>
                </div>
                <p className="mt-4 flex-1 leading-relaxed text-[#52525b]">{description}</p>
                <Installer platform={platform === "mac" ? "mac" : "win"} />
              </article>
            </ScrollReveal>
          ))}
        </div>
      </div>
    </section>
  );
}
