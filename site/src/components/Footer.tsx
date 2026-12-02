export function Footer() {
  return (
    <footer className="border-t border-black/10 bg-[#F3F1EC] py-10">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#57534E]">
        <div className="flex items-center gap-2.5">
          <img src="/assets/favicon.svg" alt="CloudDeck" className="h-5 w-5 rounded" />
          <span className="font-semibold text-[#141413]">CloudDeck</span>
          <span>•</span>
          <span>Open-source server &amp; website control panel</span>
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
