import { cn } from "@/lib/cn";
import type { SVGProps } from "react";

/** nightswatch mark: a crescent moon keeping watch beside a single star. */
export function NightswatchLogo({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={cn("h-4 w-4 shrink-0", className)}
      {...props}
    >
      <path d="M13.2 2.6a9.5 9.5 0 1 0 8.2 13.9A7.6 7.6 0 0 1 13.2 2.6Z" />
      <path d="M18 3.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" />
    </svg>
  );
}

/** Lowercase wordmark paired with the mark. The product name is always lowercase. */
export function NightswatchWordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-1.5 text-sm font-semibold tracking-tight",
        className,
      )}
    >
      <NightswatchLogo />
      <span className="truncate lowercase">nightswatch</span>
    </span>
  );
}
