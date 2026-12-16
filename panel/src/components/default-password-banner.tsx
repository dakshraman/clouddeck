"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "@/components/ui/toaster";

const DISMISS_STORAGE_KEY = "clouddeck:dismissed-default-pw-banner";

export interface DefaultPasswordBannerProps {
  initialShow: boolean;
}

export function DefaultPasswordBanner({ initialShow }: DefaultPasswordBannerProps) {
  const router = useRouter();
  const [visible, setVisible] = useState(initialShow);
  const firedRef = useRef(false);

  useEffect(() => {
    function handleAuthUpdated(event: Event) {
      const detail = (event as CustomEvent<{ isDefaultPassword?: boolean }>).detail;
      if (detail && typeof detail.isDefaultPassword === "boolean") {
        setVisible(detail.isDefaultPassword);
        if (!detail.isDefaultPassword) {
          toast.dismiss("default-password-warning");
        }
      }
    }

    window.addEventListener("clouddeck:auth-updated", handleAuthUpdated);
    return () => window.removeEventListener("clouddeck:auth-updated", handleAuthUpdated);
  }, []);

  useEffect(() => {
    if (!visible || firedRef.current) return;

    try {
      if (sessionStorage.getItem(DISMISS_STORAGE_KEY) === "1") {
        return;
      }
    } catch {
      // sessionStorage may be unavailable
    }

    firedRef.current = true;
    toast.warning("Default password in use", {
      id: "default-password-warning",
      description:
        "You are still signed in with the auto-seeded default password. Update it now to secure your panel.",
      action: {
        label: "Update password",
        onClick: () => {
          try {
            sessionStorage.setItem(DISMISS_STORAGE_KEY, "1");
          } catch {
            // ignore
          }
          router.push("/settings#security");
        },
      },
    });
  }, [visible, router]);

  return null;
}
