import type { HTMLAttributes } from "react";
import { cn } from "@/components/ui/cn";

export type LampTone = "ok" | "warn" | "error" | "idle" | "info";

const lampTone: Record<LampTone, string> = {
  ok: "bg-success ring-success/20",
  warn: "bg-warning ring-warning/20",
  error: "bg-destructive ring-destructive/20",
  idle: "bg-muted-foreground/50 ring-muted-foreground/15",
  info: "bg-brand ring-brand/20",
};

interface StatusLampProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: LampTone;
  label?: string;
}

/* The signature detail: a 6px lamp inside a 2px ring.
   Used wherever the panel reports state, never as decoration. */
export function StatusLamp({ tone = "idle", label, className, ...props }: StatusLampProps) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)} {...props}>
      <span
        className={cn("h-1.5 w-1.5 shrink-0 rounded-full ring-2", lampTone[tone])}
        aria-hidden="true"
      />
      {label ? <span className="text-xs text-muted-foreground">{label}</span> : null}
    </span>
  );
}
