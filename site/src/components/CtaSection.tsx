import { ArrowRight, Github } from "lucide-react";
import { Installer } from "./Installer";
import { ScrollReveal } from "./ScrollReveal";

export function CtaSection() {
  return (
    <section className="border-t border-black/[0.06] bg-white py-16 sm:py-24">
      <div className="site-wrap">
        <ScrollReveal>
          <div className="silk-canvas rounded-[32px] p-8 shadow-[0_28px_64px_-20px_rgba(120,24,42,0.28)] sm:p-12 lg:p-14">
          <div className="relative z-10 grid items-center gap-10 lg:grid-cols-2">
            <div>
              <h2 className="text-[clamp(30px,3.6vw,46px)] font-bold leading-[1.1] tracking-[-0.04em] text-white">
                Host your first site
              </h2>
              <p className="mt-4 max-w-md text-base leading-relaxed text-white sm:text-lg">
                Start with a Linux server or try CloudDeck locally.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a href="#install" className="pill-btn primary">
                  Install guide
                  <ArrowRight className="h-4 w-4" />
                </a>
                <a href="https://github.com/dakshraman/clouddeck" className="pill-btn glass">
                  <Github className="h-4 w-4" />
                  GitHub
                </a>
              </div>
            </div>

            <div className="rounded-3xl border border-white/25 bg-white p-6 shadow-[0_20px_48px_-14px_rgba(17,17,19,0.25)] sm:p-8">
              <div className="text-sm font-bold text-[#111113]">Quick Linux server install</div>
              <p className="mt-1 text-xs text-[#52525b]">
                Ubuntu 20.04–24.04 or Debian 11–12 • 512 MB RAM minimum
              </p>
              <Installer platform="linux" />
            </div>
          </div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
