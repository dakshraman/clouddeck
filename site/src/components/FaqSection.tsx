import { ChevronDown } from "lucide-react";
import { ScrollReveal } from "./ScrollReveal";

export function FaqSection() {
  const faqs = [
    {
      q: "How much memory does CloudDeck need?",
      a: "Start with at least 512 MB of RAM on Linux. Allow extra memory for databases, PHP workers, mail and the applications you host. Check actual usage in Monitoring before adding more sites.",
    },
    {
      q: "How does the Zero-Root security model protect my server?",
      a: "The web panel runs as an unprivileged system user ('clouddeck'). It never executes root commands directly. Instead, it sends token-authenticated typed requests over 127.0.0.1:9090 to the privileged Go daemon. The agent executes external commands using explicit, typed argument arrays with strictly validated regex patterns.",
    },
    {
      q: "Can I replace XAMPP / WAMP / MAMP on my Windows or Mac workstation?",
      a: "Yes. CloudDeck's Local Development Suite installs cleanly on Windows 10/11 (via WSL 2) and macOS (via Homebrew). You get true Nginx production parity, multi-PHP (8.1–8.4) socket switching, deep-linked phpMyAdmin, and trusted HTTPS on https://*.local without Apache rewrite quirks.",
    },
    {
      q: "How does multi-PHP coexistence work without Docker?",
      a: "CloudDeck provisions separate PHP-FPM pools for each supported PHP version (8.1, 8.2, 8.3, 8.4) listening on dedicated Unix domain sockets (/run/php/php8.x-fpm.sock). When you select a PHP version in a site's settings, CloudDeck renders the Nginx fastcgi_pass directive to point directly to that socket, achieving native execution.",
    },
    {
      q: "What developer AI tooling is integrated into CloudDeck?",
      a: "CloudDeck integrates orchestrators for Claude Code, OpenAI Codex, Antigravity, OpenCode, Aider, Ollama, Goose, and Hermes Agent. You can inspect installation states, launch them directly in the browser terminal, and store credentials safely in an encrypted mode-0600 key vault that automatically exports keys to shell sessions.",
    },
    {
      q: "How do Selective .zip Restore & S3 Replication protect my data?",
      a: "CloudDeck creates standard, cross-platform .zip archives containing your site document root and MariaDB/PostgreSQL database dumps. You can perform selective restores of individual files or databases in 1 click, download archives locally, or enable automated S3 replication for off-site redundancy.",
    },
    {
      q: "What is included in the Unified Database Studio & Observability suite?",
      a: "CloudDeck ships a built-in Unified Database Studio for MySQL/MariaDB, PostgreSQL, and Redis (including a Redis Key Browser, inline CRUD editing, visual DDL builder, and 1-click DB Clone), alongside a Live HTTP Traffic & Slow-Endpoint Inspector, 60-second Uptime & SSL Health Monitor, and real-time SSE Log Streaming.",
    },
    {
      q: "Does CloudDeck support background queue workers, .env secrets, and branch previews?",
      a: "Yes. You can run managed systemd background workers and queue daemons per site, store versioned .env secrets in the Secrets Vault with 1-click rollback, and automatically spin up isolated Git branch preview environments with HTTPS before merging.",
    },
    {
      q: "How does CloudDeck manage cron jobs and scheduled tasks?",
      a: "CloudDeck includes a visual Cron Job Manager. You can schedule tasks using human-readable presets (Every Minute, Hourly, Daily, Weekly, Monthly) or standard 5-field crontab syntax. It features 1-click 'Run Now' testing to verify scripts before scheduling, real-time stdout/stderr log capture, and active/inactive toggles.",
    },
    {
      q: "Is CloudDeck truly 100% free and open-source?",
      a: "Yes. CloudDeck is free and open-source software under the MIT license. There are no monthly per-server fees, no per-domain caps, and no paywalled 'Pro' or 'Enterprise' feature restrictions.",
    },
    {
      q: "What Linux distributions are supported in production?",
      a: "Ubuntu (20.04, 22.04, 24.04 LTS) and Debian (11, 12) on both x86_64 and arm64 architectures are fully automated by the installer. Any systemd-based Linux distribution can run CloudDeck using the static Go agent binary.",
    },
  ];

  return (
    <section id="faq" className="border-t border-black/[0.06] bg-[#fafafc] py-20 sm:py-28" aria-labelledby="faq-heading">
      <div className="site-wrap">
        <ScrollReveal>
          <div className="section-intro">
            <h2 id="faq-heading">Common questions</h2>
            <p>Find answers about installation, security, backups and everyday site management.</p>
          </div>
        </ScrollReveal>

        <ScrollReveal delay={0.08}>
          <div className="halo-card mt-12 divide-y divide-black/[0.06] px-6 sm:px-8">
          {faqs.map((faq, idx) => (
            <details
              key={faq.q}
              name="clouddeck-faq"
              className="faq-item group"
              open={idx === 0}
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-5 font-semibold text-[#111113] transition-colors hover:text-[#D94A1E]">
                <span>{faq.q}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-[#52525b] transition-transform duration-200 group-open:rotate-180 group-open:text-[#111113]" />
              </summary>
              <div className="max-w-3xl break-words pb-6 leading-relaxed text-[#52525b]">
                <p>{faq.a}</p>
              </div>
            </details>
          ))}
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
