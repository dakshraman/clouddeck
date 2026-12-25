export function Footer() {
  return (
    <footer className="border-t border-black/[0.06] bg-white py-12">
      <div className="site-wrap flex flex-col items-center justify-between gap-4 text-xs text-[#52525b] sm:flex-row">
        <div className="flex flex-wrap items-center gap-2.5">
          <img src="/assets/clouddeck-192.png" alt="CloudDeck" className="h-5 w-5 rounded-md" />
          <span className="font-semibold text-[#111113]">CloudDeck</span>
          <span>•</span>
          <span>
            Created by{" "}
            <a
              href="https://dakshraman.in"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[#111113] hover:underline"
            >
              Raman Daksh
            </a>{" "}
            (dakshraman.in)
          </span>
        </div>
        <div className="flex items-center gap-6">
          <a href="#architecture" className="transition-colors hover:text-[#111113]">Features</a>
          <a href="#install" className="transition-colors hover:text-[#111113]">Install</a>
          <a
            href="https://github.com/dakshraman/clouddeck"
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-[#111113]"
          >
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
