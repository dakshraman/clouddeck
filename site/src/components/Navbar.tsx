"use client";

import { useRef, useState } from "react";
import { Menu, X, Github } from "lucide-react";

const links = [
  ["Product tour", "#tour"], ["Features", "#architecture"], ["Compare", "#comparison"],
  ["Local development", "#local-dev"], ["FAQ", "#faq"],
];

export function Navbar() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <header className="sticky top-0 z-50 border-b border-black/10 bg-[#faf9f6]">
      <nav className="site-wrap flex h-16 items-center justify-between gap-4 lg:h-20" aria-label="Main"
        onKeyDown={event => {
          if (event.key === "Escape" && open) {
            setOpen(false);
            toggle.current?.focus();
          }
        }}
        onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}>
        <a href="#top" onClick={() => setOpen(false)} className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <img src="/assets/clouddeck-192.png" width="32" height="32" alt="" />CloudDeck
        </a>
        <button type="button" ref={toggle} aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open} aria-controls="navigation-links" onClick={() => setOpen(!open)}
          className="ml-auto p-3 lg:hidden">{open ? <X /> : <Menu />}</button>
        <div id="navigation-links" onClick={() => setOpen(false)}
          className={`${open ? "flex" : "hidden"} absolute inset-x-0 top-full flex-col border-b bg-[#faf9f6] px-6 py-4 text-sm font-medium lg:static lg:flex lg:flex-row lg:items-center lg:gap-6 lg:border-0 lg:p-0 xl:gap-8`}>
          {links.map(([name, href]) => (
            <a key={href} href={href} className="py-3 hover:text-[#0f766e]">{name}</a>
          ))}
          <a className="flex items-center gap-2 py-3 hover:text-[#0f766e]" href="https://github.com/dakshraman/clouddeck">
            <Github />GitHub
          </a>
        </div>
        <a href="#install" className="action primary" onClick={() => setOpen(false)}>Install</a>
      </nav>
    </header>
  );
}
