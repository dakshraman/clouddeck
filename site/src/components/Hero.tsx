import { ArrowRight } from "lucide-react";

export function Hero() {
  return (
    <section id="top" aria-labelledby="home-title" className="site-wrap hero">
      <div>
        <h1 id="home-title" className="font-semibold">
          Your websites,<br />your server
        </h1>
        <p className="mt-6 max-w-md text-base leading-relaxed text-[#475854] sm:text-lg">
          CloudDeck is a free, open-source hosting panel. Publish a website, set up email
          and manage databases on your own Linux server.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <a href="#install" className="action primary">Get started <ArrowRight /></a>
          <a href="#tour" className="action">Take a tour</a>
        </div>
      </div>
      <img src="/assets/hosting-island.webp" width="1448" height="1086"
        fetchPriority="high" alt="A lighthouse island built on two servers, connected to a website and an envelope" />
    </section>
  );
}
