import { cn } from "@/lib/cn";
import { type VariantProps, cva } from "class-variance-authority";
import type { Ref, TextareaHTMLAttributes } from "react";

export const textareaVariants = cva(
  "block w-full resize-y rounded-md border text-sm leading-relaxed text-foreground placeholder:text-placeholder transition-colors focus:outline-none disabled:pointer-events-none disabled:opacity-45",
  {
    variants: {
      variant: {
        default:
          "border-border bg-card focus:border-ring focus:ring-1 focus:ring-ring/40 dark:bg-muted",
        ghost:
          "cursor-pointer resize-none border-transparent bg-transparent hover:bg-accent focus:cursor-text focus:resize-y focus:border-ring focus:bg-muted focus:hover:bg-muted",
        subtle:
          "resize-none border-input bg-card transition-colors hover:border-foreground/25 focus:resize-y focus:border-ring dark:bg-white/[0.04] dark:focus:bg-white/[0.06]",
        glass:
          "border-border/80 bg-background/60 hover:bg-accent/60 focus:border-ring focus:bg-card dark:border-white/10 dark:bg-white/[0.05] dark:hover:bg-white/[0.08] dark:focus:border-ring dark:focus:bg-white/[0.09]",
      },
      size: {
        default: "px-2.5 py-1.5",
        sm: "px-2 py-1 text-xs",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> &
  VariantProps<typeof textareaVariants> & {
    ref?: Ref<HTMLTextAreaElement>;
  };

/**
 * Multiline text input primitive. `className` lands on the element for layout sizing
 * while `variant` and `size` own its visual treatment.
 */
export function Textarea({ className, variant, size, ref, ...props }: TextareaProps) {
  return (
    <textarea ref={ref} className={cn(textareaVariants({ variant, size }), className)} {...props} />
  );
}
