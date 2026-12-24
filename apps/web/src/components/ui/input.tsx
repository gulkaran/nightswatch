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
          "border-input bg-card transition-colors hover:border-foreground/25 focus:border-ring dark:bg-white/[0.04] dark:focus:bg-white/[0.06]",
        muted: "border-transparent bg-muted/60 not-focus:text-muted-foreground focus:border-ring",
      },
      size: {
        default: "h-8 px-2.5",
        sm: "h-7 px-2 text-xs",
        lg: "h-9 px-3",
      },
      hasStartIcon: {
        true: "pl-8",
        false: "",
      },
      hasEndAdornment: {
        true: "pr-10",
        false: "",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
      hasStartIcon: false,
      hasEndAdornment: false,
    },
  },
);

export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "size"> &
  Omit<VariantProps<typeof inputVariants>, "hasStartIcon" | "hasEndAdornment"> & {
    /** Decorative icon rendered inside the leading edge of the field. */
    startIcon?: ReactNode;
    /** Unit or small control rendered inside the trailing edge of the field. */
    endAdornment?: ReactNode;
    ref?: Ref<HTMLInputElement>;
  };

/**
 * Text input primitive. `className` lands on the wrapper so call sites only pass
 * layout classes; the field itself owns its look through `variant` and `size`.
 */
export function Input({
  className,
  variant,
  size,
  startIcon,
  endAdornment,
  ref,
  ...props
}: InputProps) {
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
        className={inputVariants({
          variant,
          size,
          hasStartIcon: startIcon !== undefined,
          hasEndAdornment: endAdornment !== undefined,
        })}
        {...props}
      />
      {endAdornment !== undefined ? (
        <span className="absolute right-1.5 flex items-center">{endAdornment}</span>
      ) : null}
    </div>
  );
}
