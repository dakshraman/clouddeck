"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ShieldAlert, X } from "lucide-react";
import { buttonClass } from "@/components/ui/button";

const DISMISS_STORAGE_KEY = "clouddeck:dismissed-default-pw-banner";

export interface DefaultPasswordBannerProps {
  initialShow: boolean;
}

export function DefaultPasswordBanner({ initialShow }: DefaultPasswordBannerProps) {
  const [visible, setVisible] = useState(initialShow);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(DISMISS_STORAGE_KEY) === "1") {
        setDismissed(true);
      }
    } catch {
      // sessionStorage may be unavailable
    }

    function handleAuthUpdated(event: Event) {
      const detail = (event as CustomEvent<{ isDefaultPassword?: boolean }>).detail;
      if (detail && typeof detail.isDefaultPassword === "boolean") {
        setVisible(detail.isDefaultPassword);
      }
    }

    window.addEventListener("clouddeck:auth-updated", handleAuthUpdated);
    return () => window.removeEventListener("clouddeck:auth-updated", handleAuthUpdated);
  }, []);

  if (!visible || dismissed) return null;

  function handleDismiss() {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_STORAGE_KEY, "1");
    } catch {
      // ignore
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-4 sm:px-5 lg:px-8">
      <div
        role="alert"
        className="flex flex-col gap-3 rounded-lg border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-amber-950 dark:text-amber-100 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="flex items-start gap-3 sm:items-center">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-amber-500/20 text-amber-700 dark:text-amber-400">
            <ShieldAlert size={18} aria-hidden="true" />
          </div>
          <div className="text-xs sm:text-sm">
            <span className="font-medium">Default password in use.</span>{" "}
            <span className="text-amber-900/85 dark:text-amber-200/85">
              You are still signed in with the auto-seeded default password. Update it now to secure your panel.
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2 self-end sm:self-center">
          <Link
            href="/settings#security"
            className={buttonClass("outline", "sm")}
          >
            Update password
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
          <button
            type="button"
            onClick={handleDismiss}
            aria-label="Dismiss security warning"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-amber-800/80 transition-colors hover:bg-amber-500/20 hover:text-amber-950 dark:text-amber-200/80 dark:hover:text-amber-100"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
