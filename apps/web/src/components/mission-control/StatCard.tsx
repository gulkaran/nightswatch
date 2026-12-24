import { cn } from "@/lib/cn";
import { createLink } from "@tanstack/react-router";
import { ArrowUpRight, type LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

export const HERO_GRADIENT_TEXT_CLASS =
  "bg-linear-to-b from-foreground via-foreground/85 to-foreground/45 bg-clip-text pb-[0.1em] font-semibold leading-none tracking-tight tabular-nums text-transparent";

export function StatCard({ className, ...props }: ComponentProps<"section">) {
  return (
    <section
      className={cn(
        "group/card context-glass relative isolate flex min-w-0 flex-col gap-3 overflow-hidden rounded-2xl p-4",
        "before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:bg-[radial-gradient(90%_60%_at_50%_115%,var(--primary),transparent)] before:opacity-[0.03] hover:before:opacity-[0.09] motion-safe:before:transition-opacity motion-safe:before:duration-200 dark:before:opacity-[0.07] dark:hover:before:opacity-20",
        className,
      )}
      {...props}
    />
  );
}

export const StatCardLink = createLink(function StatCardAnchor({
  className,
  children,
  ...props
}: ComponentProps<"a">) {
  return (
    <a
      className={cn(
        "flex min-w-0 flex-col gap-3 focus-visible:outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset",
        className,
      )}
      {...props}
    >
      {children}
    </a>
  );
});

export function StatCardHeader({
  icon: Icon,
  title,
  caption,
  readout,
}: {
  icon: LucideIcon;
  title: string;
  caption: ReactNode;
  readout?: string | null;
}) {
  return (
    <div className="flex h-5 min-w-0 items-center gap-1.5">
      <Icon className="size-3.5 shrink-0 text-icon-muted" aria-hidden="true" />
      <span
        className={cn(
          "text-xs font-medium text-muted-foreground",
          readout ? "min-w-0 truncate" : "shrink-0",
        )}
      >
        {title}
      </span>
      <span
        className={cn(
          "ml-auto text-right text-2xs tabular-nums",
          readout
            ? "shrink-0 whitespace-nowrap font-medium text-foreground"
            : "min-w-0 truncate text-secondary-label",
        )}
      >
        {readout ?? caption}
      </span>
      <span
        aria-hidden="true"
        className="grid size-5 shrink-0 place-items-center rounded-full bg-foreground/[0.06] text-icon-muted group-hover/card:bg-primary group-hover/card:text-primary-foreground group-focus-within/card:bg-primary group-focus-within/card:text-primary-foreground"
      >
        <ArrowUpRight className="size-3 motion-safe:transition-transform motion-safe:duration-100 motion-safe:ease-out motion-safe:group-hover/card:translate-x-px motion-safe:group-hover/card:-translate-y-px" />
      </span>
    </div>
  );
}

export function StatCardHero({
  value,
  title,
  children,
}: {
  value: string;
  title?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <span
        title={title}
        className="shrink-0 text-[1.75rem] font-semibold leading-none tracking-tight tabular-nums text-foreground"
      >
        {value}
      </span>
      {children}
    </div>
  );
}

export function StatCardLegend({ className, ...props }: ComponentProps<"ul">) {
  return <ul className={cn("grid auto-cols-fr grid-flow-col gap-1", className)} {...props} />;
}

export function StatCardLegendItem({
  marker,
  value,
  className,
  ...props
}: Omit<ComponentProps<"li">, "value"> & { marker: ReactNode; value: string }) {
  return (
    <li
      className={cn(
        "relative z-10 flex min-w-0 items-center gap-1.5 text-xs font-medium leading-4 tabular-nums text-foreground",
        className,
      )}
      {...props}
    >
      {marker}
      <span>{value}</span>
    </li>
  );
}
