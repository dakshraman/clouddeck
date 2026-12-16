"use client";

import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { cn } from "@/components/ui/cn";

export type ToastVariant = "success" | "error" | "warning" | "info";

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  id?: string;
  description?: string;
  duration?: number;
  action?: ToastAction;
}

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
  duration: number;
  action?: ToastAction;
}

type ToastListener = (items: ToastItem[]) => void;

const MAX_TOASTS = 5;
const DEFAULT_DURATION: Record<ToastVariant, number> = {
  success: 4200,
  info: 4500,
  warning: 5500,
  error: 6500,
};

let toasts: ToastItem[] = [];
const listeners = new Set<ToastListener>();
let seq = 0;

function emit() {
  const snapshot = [...toasts];
  for (const listener of listeners) {
    listener(snapshot);
  }
}

function normalizeOptions(options?: ToastOptions | string): ToastOptions {
  if (!options) return {};
  if (typeof options === "string") return { description: options };
  return options;
}

function pushToast(variant: ToastVariant, title: string, options?: ToastOptions | string): string {
  const opts = normalizeOptions(options);
  const id = opts.id ?? `toast-${++seq}-${Date.now()}`;
  const duration = opts.duration ?? DEFAULT_DURATION[variant];
  const item: ToastItem = {
    id,
    variant,
    title,
    description: opts.description,
    duration,
    action: opts.action,
  };

  const existingIndex = toasts.findIndex((t) => t.id === id);
  if (existingIndex >= 0) {
    toasts = [...toasts.slice(0, existingIndex), item, ...toasts.slice(existingIndex + 1)];
  } else {
    toasts = [item, ...toasts].slice(0, MAX_TOASTS);
  }
  emit();
  return id;
}

function dismissToast(id: string) {
  if (!toasts.some((t) => t.id === id)) return;
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

function clearToasts() {
  if (toasts.length === 0) return;
  toasts = [];
  emit();
}

export const toast = {
  success: (title: string, options?: ToastOptions | string) => pushToast("success", title, options),
  error: (title: string, options?: ToastOptions | string) => pushToast("error", title, options),
  warning: (title: string, options?: ToastOptions | string) => pushToast("warning", title, options),
  info: (title: string, options?: ToastOptions | string) => pushToast("info", title, options),
  dismiss: dismissToast,
  clear: clearToasts,
};

const variantIcon: Record<ToastVariant, LucideIcon> = {
  success: CircleCheck,
  error: CircleAlert,
  warning: TriangleAlert,
  info: Info,
};

const variantStyle: Record<ToastVariant, { border: string; icon: string }> = {
  success: {
    border: "border-emerald-500/30",
    icon: "text-emerald-600 dark:text-emerald-400",
  },
  error: {
    border: "border-red-500/35",
    icon: "text-red-600 dark:text-red-400",
  },
  warning: {
    border: "border-amber-500/35",
    icon: "text-amber-600 dark:text-amber-400",
  },
  info: {
    border: "border-brand/35",
    icon: "text-brand",
  },
};

function ToastCard({ item }: { item: ToastItem }) {
  const [paused, setPaused] = useState(false);
  const Icon = variantIcon[item.variant];
  const style = variantStyle[item.variant];

  useEffect(() => {
    if (paused || item.duration <= 0) return;
    const timer = window.setTimeout(() => {
      dismissToast(item.id);
    }, item.duration);
    return () => window.clearTimeout(timer);
  }, [item.id, item.duration, paused]);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, x: 24, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 24, scale: 0.96 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      role={item.variant === "error" ? "alert" : "status"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className={cn(
        "pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-xl border bg-popover/95 px-4 py-3 text-popover-foreground shadow-lg backdrop-blur-md",
        style.border,
      )}
    >
      <Icon size={17} className={cn("mt-0.5 shrink-0", style.icon)} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-medium leading-snug text-foreground break-words">
          {item.title}
        </p>
        {item.description ? (
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground break-words">
            {item.description}
          </p>
        ) : null}
        {item.action ? (
          <button
            type="button"
            onClick={() => {
              item.action?.onClick();
              dismissToast(item.id);
            }}
            className="mt-2 inline-flex items-center rounded-md bg-secondary px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:bg-secondary/80"
          >
            {item.action.label}
          </button>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => dismissToast(item.id)}
        aria-label="Dismiss notification"
        className="shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </motion.div>
  );
}

export function Toaster() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    setItems([...toasts]);
    listeners.add(setItems);
    return () => {
      listeners.delete(setItems);
    };
  }, []);

  return (
    <div
      data-testid="toaster"
      aria-live="polite"
      aria-label="Notifications"
      className="pointer-events-none fixed right-4 top-4 z-[100] flex w-[380px] max-w-[calc(100vw-2rem)] flex-col gap-2.5"
    >
      <AnimatePresence initial={false} mode="popLayout">
        {items.map((item) => (
          <ToastCard key={item.id} item={item} />
        ))}
      </AnimatePresence>
    </div>
  );
}
