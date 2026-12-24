import { cn } from "@/lib/cn";
import { type VariantProps, cva } from "class-variance-authority";
import type { InputHTMLAttributes, ReactNode, Ref } from "react";

export const inputVariants = cva(
  "w-full rounded-md border text-sm text-foreground placeholder:text-placeholder focus:outline-none disabled:pointer-events-none disabled:opacity-45 [&::-webkit-search-cancel-button]:hidden",
  {
    variants: {
      variant: {
        default:
          "border-border bg-card focus:border-ring focus:ring-1 focus:ring-ring/40 dark:bg-muted",
        ghost:
          "cursor-pointer border-transparent bg-transparent hover:bg-accent focus:cursor-text focus:border-ring focus:bg-muted focus:hover:bg-muted",
        subtle:
          "border-border bg-transparent transition-colors hover:bg-accent/50 focus:border-ring focus:bg-muted/60 focus:hover:bg-muted/60",
        muted: "border-transparent bg-muted/60 not-focus:text-muted-foreground focus:border-ring",
        glass:
          "border-border/80 bg-background/60 hover:bg-accent/60 focus:border-ring focus:bg-card dark:border-white/10 dark:bg-white/[0.05] dark:hover:bg-white/[0.08] dark:focus:border-ring dark:focus:bg-white/[0.09]",
      },
      size: {
        default: "h-8 px-2.5",
        sm: "h-7 px-2 text-xs",
        lg: "h-10 px-3 text-base",
      },
      hasStartIcon: {
        true: "pl-8",
        false: "",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      hasStartIcon: false,
    },
  },
);

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size"> &
  Omit<VariantProps<typeof inputVariants>, "hasStartIcon"> & {
    /** Decorative icon rendered inside the leading edge of the field. */
    startIcon?: ReactNode;
    ref?: Ref<HTMLInputElement>;
  };

/**
 * Text input primitive. `className` lands on the wrapper so call sites only pass
 * layout classes; the field itself owns its look through `variant` and `size`.
 */
export function Input({ className, variant, size, startIcon, ref, ...props }: InputProps) {
  return (
    <div className={cn("relative flex items-center", className)}>
      {startIcon ? (
        <span
          className="pointer-events-none absolute left-2.5 flex text-icon-muted [&_svg]:h-4 [&_svg]:w-4"
          aria-hidden="true"
        >
          {startIcon}
        </span>
      ) : null}
      <input
        ref={ref}
        className={inputVariants({ variant, size, hasStartIcon: startIcon !== undefined })}
        {...props}
      />
    </div>
  );
}
