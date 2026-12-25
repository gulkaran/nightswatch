import { type ButtonProps, buttonVariants } from "@/components/ui/button";
import { useCopyFeedback } from "@/lib/clipboard";
import { cn } from "@/lib/cn";
import { Copy } from "lucide-react";

export interface CopyButtonProps {
  value: string;
  label: string;
  copiedLabel?: string;
  size?: ButtonProps["size"];
  variant?: ButtonProps["variant"];
  className?: string;
}

export function CopyButton({
  value,
  label,
  copiedLabel = "Copied",
  size = "icon-sm",
  variant = "ghost",
  className,
}: CopyButtonProps) {
  const { state, copy } = useCopyFeedback();

  const isCopied = state.status === "copied";
  const accessibleLabel = isCopied ? copiedLabel : label;

  return (
    <span className="inline-flex shrink-0 items-center gap-1.5">
      {state.status === "failed" ? (
        <span role="alert" className="text-xs text-error-foreground">
          Copy manually
        </span>
      ) : null}
      <button
        type="button"
        aria-label={accessibleLabel}
        title={accessibleLabel}
        data-copy-state={state.status}
        onClick={() => void copy(value)}
        className={cn(
          buttonVariants({ variant, size }),
          "motion-safe:transition-[background-color,color,box-shadow,scale] motion-safe:duration-150 motion-safe:ease-out",
          isCopied &&
            "bg-success-surface text-success-foreground hover:bg-success-surface hover:text-success-foreground ring-1 ring-success/25",
          className,
        )}
      >
        <span
          className="relative inline-flex h-4 w-4 items-center justify-center"
          aria-hidden="true"
        >
          <Copy
            className={cn(
              "absolute h-4 w-4 motion-safe:transition-[opacity,transform] motion-safe:duration-150 motion-safe:ease-out",
              isCopied
                ? "pointer-events-none -rotate-12 scale-50 opacity-0"
                : "rotate-0 scale-100 opacity-100",
            )}
          />
          <svg
            key={state.count}
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
            className={cn(
              "absolute h-4 w-4",
              isCopied
                ? "copy-check-enter opacity-100"
                : "pointer-events-none rotate-12 scale-50 opacity-0 motion-safe:transition-[opacity,transform] motion-safe:duration-150 motion-safe:ease-out",
            )}
          >
            <path d="M4 12 9 17 20 6" className={isCopied ? "copy-check-stroke" : undefined} />
          </svg>
        </span>
      </button>
    </span>
  );
}
