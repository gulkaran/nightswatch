import { cn } from "@/lib/cn";
import { type VariantProps, cva } from "class-variance-authority";
import type { HTMLAttributes } from "react";

export const badgeVariants = cva(
  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight tracking-tight",
  {
    variants: {
      variant: {
        default: "border-transparent bg-[var(--accent)] text-[var(--accent-fg)]",
        secondary: "border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--fg-muted)]",
        outline: "border-[var(--border-strong)] bg-transparent text-[var(--fg)]",
        matched: "border-[var(--matched-border)] bg-[var(--matched-bg)] text-[var(--matched-fg)]",
        missing: "border-[var(--missing-border)] bg-[var(--missing-bg)] text-[var(--missing-fg)]",
        stretch: "border-[var(--stretch-border)] bg-[var(--stretch-bg)] text-[var(--stretch-fg)]",
        info: "border-[var(--info-border)] bg-[var(--info-bg)] text-[var(--info-fg)]",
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
