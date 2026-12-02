export function Footer() {
  return (
    <footer className="border-t border-black/10 bg-[#F3F1EC] py-10">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#57534E]">
        <div className="flex flex-wrap items-center gap-2.5">
          <img src="/assets/favicon.svg" alt="CloudDeck" className="h-5 w-5 rounded" />
          <span className="font-semibold text-[#141413]">CloudDeck</span>
          <span>•</span>
          <span>
            Created by{" "}
            <a
              href="https://dakshraman.in"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[#0F766E] hover:underline"
            >
              Raman Daksh
            </a>{" "}
            (dakshraman.in)
          </span>
        </div>
        <div className="flex items-center gap-5">
          <a href="#tour" className="hover:text-[#141413] transition-colors">Features</a>
          <a href="#install" className="hover:text-[#141413] transition-colors">Install</a>
          <a href="https://github.com/dakshraman/clouddeck" target="_blank" rel="noopener noreferrer" className="hover:text-[#141413] transition-colors">
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
