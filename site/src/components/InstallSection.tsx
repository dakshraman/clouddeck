"use client";

import { useState } from "react";
import { Installer, platforms, type Platform } from "./Installer";

const options = {
  linux: ["Ubuntu 20.04–24.04 or Debian 11–12", "Use a fresh server with administrator access. The installer sets up Nginx, PHP-FPM, database services and panel HTTPS."],
  mac: ["macOS on Apple Silicon or Intel", "The installer uses Homebrew for local web services and sets up trusted HTTPS on your Mac."],
  win: ["Windows 10 or 11 with WSL 2", "The installer sets up WSL 2 and imports a local certificate authority into the Windows certificate store."],
};

export function InstallSection() {
  const [platform, setPlatform] = useState<Platform>("linux");
  const [requirements, description] = options[platform];
  return (
    <section id="install" className="border-y border-black/10 py-16 sm:py-24">
      <div className="site-wrap grid items-start gap-8 lg:grid-cols-2">
        <div>
          <h2 className="closing-title">Install CloudDeck</h2>
          <p className="mt-4 max-w-md leading-relaxed text-[#475854]">
            Choose Linux for a hosted server or set up a local development environment on your computer.
          </p>
          <dl className="mt-6 max-w-md divide-y divide-black/10 text-sm">
            {[["Linux server memory", "512 MB minimum"], ["Architecture", "x86_64 or ARM64"],
              ["Panel permissions", "Unprivileged user"], ["License", "MIT"]].map(([item, value]) => (
              <div key={item} className="flex justify-between gap-4 py-3"><dt>{item}</dt><dd className="font-medium">{value}</dd></div>
            ))}
          </dl>
        </div>
        <div className="rounded-2xl border border-black/10 bg-white p-5 sm:p-8">
          <div role="group" aria-label="Installation platform" className="flex flex-wrap gap-1">
            {(["linux", "mac", "win"] as const).map((key) => (
              <button key={key} type="button" aria-pressed={key === platform} onClick={() => setPlatform(key)}
                className="rounded-lg px-3 py-3 text-sm font-medium hover:bg-[#f1f3ed] aria-pressed:bg-[#09695f] aria-pressed:text-white">
                {platforms[key].name}
              </button>
            ))}
          </div>
          <h3 className="mt-6 text-lg font-semibold">{requirements}</h3>
          <p className="mt-3 leading-relaxed text-[#475854]">{description}</p>
          <Installer key={platform} platform={platform} />
        </div>
      </div>
    </section>
  );
}
