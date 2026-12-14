import { cn } from "@/lib/cn";
import { type VariantProps, cva } from "class-variance-authority";
import type { HTMLAttributes } from "react";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-medium leading-tight tracking-tight",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-border bg-secondary text-muted-foreground",
        outline: "border-input bg-transparent text-foreground",
        matched: "border-success/30 bg-success-surface text-success-foreground",
        missing: "border-error/30 bg-error-surface text-error-foreground",
        stretch: "border-warning/30 bg-warning-surface text-warning-foreground",
        info: "border-info/30 bg-info-surface text-info-foreground",
        glass:
          "border-foreground/10 bg-foreground/[0.04] text-muted-foreground backdrop-blur-md dark:border-white/10 dark:bg-white/[0.06]",
      },
    },
    defaultVariants: {
      variant: "secondary",
    },
  },
);

export type BadgeProps = HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>;

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
