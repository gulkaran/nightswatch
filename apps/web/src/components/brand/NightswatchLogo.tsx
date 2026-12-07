import { cn } from "@/lib/cn";
import type { ImgHTMLAttributes } from "react";

/** Nightswatch crow mascot mark. */
export function NightswatchLogo({
  className,
  alt = "",
  ...props
}: ImgHTMLAttributes<HTMLImageElement>) {
  return (
    <img
      src="/nightswatch-crow.png"
      alt={alt}
      aria-hidden={alt === "" ? true : undefined}
      className={cn("h-5 w-5 shrink-0 rounded-sm object-contain", className)}
      {...props}
    />
  );
}

/** Lowercase wordmark paired with the crow mascot. */
export function NightswatchWordmark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "flex min-w-0 items-center gap-2 text-sm font-semibold tracking-tight",
        className,
      )}
    >
      <NightswatchLogo className="h-5 w-5" />
      <span className="truncate lowercase">nightswatch</span>
    </span>
  );
}
