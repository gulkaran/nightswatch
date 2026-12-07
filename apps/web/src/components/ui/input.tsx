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
      },
      size: {
        default: "h-8 px-2.5",
        sm: "h-7 px-2 text-xs",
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
