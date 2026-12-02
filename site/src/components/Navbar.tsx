"use client";

import { useState } from "react";
import { Menu, X, Github, ArrowRight } from "lucide-react";

export function Navbar() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <header className="sticky top-3 z-50 mx-auto w-full max-w-6xl px-4 sm:px-6">
      <nav
        aria-label="Main Navigation"
        className="quiet-nav flex items-center justify-between rounded-xl px-4 py-2.5 sm:px-5"
      >
        <a href="#top" className="flex items-center gap-2.5">
          <img
            src="/assets/favicon.svg"
            alt="CloudDeck"
            className="h-7 w-7 rounded-lg shrink-0"
          />
          <span className="text-sm font-semibold tracking-tight text-[#141413]">
            CloudDeck
          </span>
        </a>

        <div className="hidden md:flex items-center gap-6 text-sm font-medium text-[#57534E]">
          <a href="#tour" className="hover:text-[#141413] transition-colors">
            Features
          </a>
          <a href="#architecture" className="hover:text-[#141413] transition-colors">
            Capabilities
          </a>
          <a href="#comparison" className="hover:text-[#141413] transition-colors">
            Compare
          </a>
          <a href="#local-dev" className="hover:text-[#141413] transition-colors">
            Local Dev
          </a>
          <a href="#install" className="hover:text-[#141413] transition-colors">
            Install
          </a>
          <a href="#faq" className="hover:text-[#141413] transition-colors">
            FAQ
          </a>
        </div>

        <div className="hidden sm:flex items-center gap-2.5">
          <a
            href="https://github.com/dakshraman/clouddeck"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1.5 rounded-lg border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#57534E] hover:text-[#141413] hover:border-black/20 transition-colors"
          >
            <Github className="h-3.5 w-3.5" />
            <span>GitHub</span>
          </a>
          <a
            href="#install"
            className="flex items-center gap-1.5 rounded-lg bg-[#0F766E] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#115E59] transition-colors"
          >
            <span>Get started</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </a>
        </div>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          className="md:hidden rounded-lg p-1.5 text-[#57534E] hover:bg-black/5 hover:text-[#141413]"
          aria-label="Toggle menu"
        >
          {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </nav>

      {mobileMenuOpen && (
        <div className="mt-2 rounded-xl border border-black/10 bg-white p-4 shadow-lg md:hidden">
          <div className="flex flex-col space-y-3 text-sm font-medium text-[#57534E]">
            <a href="#tour" onClick={() => setMobileMenuOpen(false)} className="hover:text-[#141413]">Features</a>
            <a href="#architecture" onClick={() => setMobileMenuOpen(false)} className="hover:text-[#141413]">Capabilities</a>
            <a href="#comparison" onClick={() => setMobileMenuOpen(false)} className="hover:text-[#141413]">Compare</a>
            <a href="#local-dev" onClick={() => setMobileMenuOpen(false)} className="hover:text-[#141413]">Local Dev</a>
            <a href="#install" onClick={() => setMobileMenuOpen(false)} className="hover:text-[#141413]">Install</a>
            <a href="#faq" onClick={() => setMobileMenuOpen(false)} className="hover:text-[#141413]">FAQ</a>
          </div>
        </div>
      )}
    </header>
  );
}
