"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

export const platforms = {
  linux: {
    name: "Linux",
    environment: "a shell on your server",
    command: "curl -fsSL https://clouddeck.dakshraman.in/install.sh | sudo bash",
  },
  mac: {
    name: "macOS",
    environment: "a shell on your Mac",
    command: "curl -fsSL https://clouddeck.dakshraman.in/install.sh | bash",
  },
  win: {
    name: "Windows",
    environment: "PowerShell",
    command: "irm https://clouddeck.dakshraman.in/install.ps1 | iex",
  },
};

export type Platform = keyof typeof platforms;

export function Installer({ platform }: { platform: Platform }) {
  const [result, setResult] = useState<"idle" | "copied" | "manual">("idle");
  const details = useRef<HTMLDetailsElement>(null);
  const { command, name, environment } = platforms[platform];

  useEffect(() => {
    if (result !== "copied") return;
    const timer = setTimeout(() => setResult("idle"), 2400);
    return () => clearTimeout(timer);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setResult("copied");
    } catch {
      if (details.current) details.current.open = true;
      setResult("manual");
    }
  }

  return (
    <div className="mt-6 border-t border-black/[0.06] pt-5">
      <button className="pill-btn primary" onClick={copy} type="button" aria-live="polite">
        {result === "copied" ? (
          <>
            <Check className="h-4 w-4 text-[#FF8A5B]" />
            <span>Copied for {name}</span>
          </>
        ) : (
          <>
            <Copy className="h-4 w-4" />
            <span>Copy {name} command</span>
          </>
        )}
      </button>
      <details ref={details} className="mt-4 text-sm">
        <summary className="cursor-pointer font-medium text-[#111113] hover:text-[#D94A1E]">
          View installation command
        </summary>
        <p className="mt-3 text-[#52525b]" role="status">
          {result === "manual" && "Clipboard unavailable. Select and copy the command below. "}
          Review the installer before running it in {environment}.
        </p>
        <p className="mt-2 select-all break-words rounded-2xl border border-black/[0.06] bg-[#fafafc] px-3.5 py-2.5 font-mono text-xs leading-6 text-[#111113]">
          {command}
        </p>
      </details>
    </div>
  );
}
