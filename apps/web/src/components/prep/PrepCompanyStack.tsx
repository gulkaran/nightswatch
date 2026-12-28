import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { GoogleIcon } from "@/components/brand/GoogleIcon";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/cn";
import { deriveCompanyDomain } from "@nightswatch/shared";
import type { CSSProperties, ReactNode } from "react";

function MicrosoftMark() {
  return (
    <svg viewBox="0 0 23 23" aria-hidden="true" className="size-[52%]">
      <path fill="#F25022" d="M1 1h10v10H1z" />
      <path fill="#7FBA00" d="M12 1h10v10H12z" />
      <path fill="#00A4EF" d="M1 12h10v10H1z" />
      <path fill="#FFB900" d="M12 12h10v10H12z" />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-[58%] -translate-y-[4%]">
      <path
        fill="#1D1D1F"
        d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
      />
    </svg>
  );
}

/**
 * Marks whose fetched logo does not survive a small circle: Google's comes back 16px wide, and
 * the circle cuts into Apple's and Microsoft's, which run to the edges of their square.
 */
const DRAWN_MARKS: Record<string, ReactNode> = {
  "apple.com": <AppleMark />,
  "google.com": <GoogleIcon className="size-[64%]" />,
  "microsoft.com": <MicrosoftMark />,
};

const SIZES = {
  sm: { disc: "size-5", overlap: 9, max: 4 },
  md: { disc: "size-6", overlap: 10, max: 8 },
} as const;

/** One circle in the stack, named in a tooltip. */
function StackItem({
  label,
  tooltip = label,
  shift,
  focusable,
  className,
  children,
}: {
  label: string;
  tooltip?: string;
  shift: number;
  focusable: boolean;
  className: string;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild tabIndex={focusable ? 0 : undefined}>
        <span
          role="img"
          aria-label={label}
          style={{ "--shift": `${shift}px` } as CSSProperties}
          className={cn(
            "pointer-events-auto relative flex shrink-0 rounded-full outline-none ring-2 ring-background light:in-[a:hover]:ring-accent",
            "translate-x-(--shift) transition-transform duration-250 ease-drawer motion-reduce:transition-none",
            "group-hover/stack:translate-x-0 group-has-[:focus-visible]/stack:translate-x-0 focus-visible:ring-ring",
            // Covers the gap to the next circle, so crossing it never folds the stack.
            "before:absolute before:-inset-x-1 before:-inset-y-1.5",
            className,
          )}
        >
          <span className="relative flex size-full items-center justify-center overflow-hidden rounded-full bg-card after:absolute after:inset-0 after:rounded-full after:border after:border-black/10 dark:bg-neutral-800 dark:after:border-white/20">
            {children}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent className="pointer-events-none max-w-60 rounded-md px-2 py-1 font-medium motion-safe:animate-[tooltip-in_100ms_ease-out]">
        {tooltip}
      </TooltipContent>
    </Tooltip>
  );
}

/**
 * Overlapping company logos that fan out while pointed at or focused. The fanned width is the
 * layout width and the folded state is only a transform, so opening it moves nothing else.
 */
export function PrepCompanyStack({
  companies,
  size = "md",
  align = "start",
  focusable = false,
}: {
  companies: readonly string[];
  size?: keyof typeof SIZES;
  /** The edge the folded stack rests against. */
  align?: "start" | "end";
  /** Lets the keyboard reach each logo. Off inside a link, which is one tab stop. */
  focusable?: boolean;
}) {
  if (companies.length === 0) return null;
  const { disc, overlap, max } = SIZES[size];
  const shown = companies.slice(0, max);
  const hidden = companies.slice(max);
  const last = shown.length - (hidden.length > 0 ? 0 : 1);
  const shiftOf = (index: number) => (align === "start" ? -index : last - index) * overlap;

  return (
    <TooltipProvider delayDuration={200} skipDelayDuration={300} disableHoverableContent>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset is for form fields, and these are logos. */}
      <span
        role="group"
        aria-label="Companies"
        className="group/stack pointer-events-none inline-flex items-center gap-1"
      >
        {shown.map((company, index) => {
          const mark = DRAWN_MARKS[deriveCompanyDomain(company) ?? ""];
          return (
            <StackItem
              key={company}
              label={company}
              shift={shiftOf(index)}
              focusable={focusable}
              className={disc}
            >
              {mark ? (
                <span className="flex size-full items-center justify-center bg-white">{mark}</span>
              ) : (
                <CompanyAvatar
                  company={company}
                  className="size-full rounded-full bg-transparent text-muted-foreground"
                />
              )}
            </StackItem>
          );
        })}
        {hidden.length > 0 ? (
          <StackItem
            label={`${hidden.length} more: ${hidden.join(", ")}`}
            tooltip={hidden.join(", ")}
            shift={shiftOf(last)}
            focusable={focusable}
            className={disc}
          >
            <span className="text-3xs font-medium tracking-tight text-muted-foreground tabular-nums">
              +{hidden.length}
            </span>
          </StackItem>
        ) : null}
      </span>
    </TooltipProvider>
  );
}
