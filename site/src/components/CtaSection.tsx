import { ArrowRight, Github } from "lucide-react";
import { Installer } from "./Installer";

export function CtaSection() {
  return (
    <section className="border-t border-black/10 bg-[#f1f3ed] py-16">
      <div className="site-wrap grid items-center gap-8 md:grid-cols-2">
        <div>
          <h2 className="closing-title">Host your first site</h2>
          <p className="mt-4 text-[#475854]">Start with a Linux server or try CloudDeck locally.</p>
        </div>
        <div>
          <div className="flex flex-wrap gap-3">
            <a href="#install" className="action primary">Install guide <ArrowRight /></a>
            <a href="https://github.com/dakshraman/clouddeck" className="action"><Github />GitHub</a>
          </div>
          <Installer platform="linux" />
        </div>
      </div>
    </section>
  );
}
