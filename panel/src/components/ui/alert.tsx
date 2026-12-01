import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/components/ui/cn";

export type AlertVariant = "error" | "success" | "warning" | "info";

const variantClass: Record<AlertVariant, string> = {
  error:
    "border-destructive/25 bg-destructive/5 text-foreground [--alert-accent:hsl(var(--destructive))]",
  success:
    "border-success/25 bg-success/5 text-foreground [--alert-accent:hsl(var(--success))]",
  warning:
    "border-warning/30 bg-warning/5 text-foreground [--alert-accent:hsl(var(--warning))]",
  info: "border-brand/25 bg-brand/5 text-foreground [--alert-accent:hsl(var(--brand))]",
};

const variantIcon: Record<AlertVariant, LucideIcon> = {
  error: CircleAlert,
  success: CircleCheck,
  warning: TriangleAlert,
  info: Info,
};

interface AlertProps {
  variant?: AlertVariant;
  className?: string;
  children: ReactNode;
}

export function Alert({ variant = "error", className, children }: AlertProps) {
  const Icon = variantIcon[variant];
  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={cn(
        "flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm",
        variantClass[variant],
        className,
      )}
    >
      <Icon
        size={16}
        className="mt-0.5 shrink-0 text-[var(--alert-accent)]"
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
