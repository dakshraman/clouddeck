import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/components/ui/cn";

/* Status reads as a lamp and a word, never a filled pill.
   Neutral badges stay plain text; live states get the 6px lamp. */
const badgeVariants = cva(
  "inline-flex items-center gap-1.5 text-xs font-medium leading-4",
  {
    variants: {
      variant: {
        neutral: "text-muted-foreground",
        green:
          "text-foreground before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full before:bg-success",
        red: "text-foreground before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full before:bg-destructive",
        amber:
          "text-foreground before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full before:bg-warning",
        indigo:
          "text-foreground before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full before:bg-brand",
      },
    },
    defaultVariants: {
      variant: "neutral",
    },
  },
);

export type BadgeVariant = "neutral" | "green" | "red" | "amber" | "indigo";

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
  VariantProps<typeof badgeVariants> { }

export function Badge({ variant = "neutral", className, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
