import { Apple, Laptop } from "lucide-react";
import { Installer } from "./Installer";

export function LocalDevSuite() {
  return (
    <section id="local-dev" className="border-t border-black/10 bg-[#f1f3ed] py-16 sm:py-24">
      <div className="site-wrap">
        <div className="section-intro">
          <h2>Build on your laptop</h2>
          <p>Test sites on local domains with Nginx and trusted HTTPS before publishing them on your server.</p>
        </div>
        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {[
            { platform: "win", icon: Laptop, name: "Windows 10 and 11",
              description: "Run the web stack in WSL 2. Edit files in VS Code, Cursor or PhpStorm and use the local certificate authority in Windows." },
            { platform: "mac", icon: Apple, name: "macOS",
              description: "Use Homebrew to run Nginx, MariaDB and PHP on Apple Silicon or Intel. Trust local certificates in your Mac’s keychain." },
          ].map(({ platform, icon: Icon, name, description }) => (
            <article key={platform} className="flex flex-col rounded-2xl border border-black/10 bg-white p-6 sm:p-8">
              <h3 className="flex items-center gap-3 text-xl font-semibold"><Icon />{name}</h3>
              <p className="mt-4 flex-1 leading-relaxed text-[#475854]">{description}</p>
              <Installer platform={platform === "mac" ? "mac" : "win"} />
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
