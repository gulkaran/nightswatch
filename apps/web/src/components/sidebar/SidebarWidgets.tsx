import { CompanyAvatar } from "@/components/brand/CompanyAvatar";
import { PROVIDER_LABELS, ProviderIcon } from "@/components/brand/ProviderIcon";
import { fetchUsagePlans, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import { resetCountdown } from "@/lib/reset-countdown";
import type { ApplicationSummary } from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { SidebarNavCount, SidebarNavGroup, SidebarNavSubItem } from "./SidebarNav";

const VISIBLE_ACTIONS = 3;
/** A plan window under this share left is about to stall Prepare runs. */
const LOW_HEADROOM_PERCENT = 20;

/** The applications waiting on the user, so they can jump to one from any page. */
export function NeedsActionGroup({
  applications,
  activeId,
}: {
  applications: ApplicationSummary[];
  activeId: string | null;
}) {
  const hidden = applications.length - VISIBLE_ACTIONS;

  return (
    <SidebarNavGroup
      label="Needs your action"
      icon={CircleAlert}
      collapsed={false}
      active={applications.some((application) => application.id === activeId)}
      firstPage="/"
      trailing={
        applications.length > 0 ? (
          <SidebarNavCount value={applications.length} tone="attention" />
        ) : undefined
      }
    >
      {applications.slice(0, VISIBLE_ACTIONS).map((application) => {
        const provider = application.latestStep?.provider ?? null;
        return (
          <SidebarNavSubItem
            key={application.id}
            to="/apps/$id"
            params={{ id: application.id }}
            label={application.title}
            title={`${application.company} · ${application.title}`}
            active={application.id === activeId}
            leading={
              <CompanyAvatar
                company={application.company}
                logoUrl={application.companyLogoUrl}
                postingUrl={application.postingUrl}
              />
            }
            trailing={provider ? <ProviderIcon provider={provider} className="size-3.5" /> : null}
          />
        );
      })}
      {hidden > 0 ? <SidebarNavSubItem to="/" label={`${hidden} more`} active={false} /> : null}
    </SidebarNavGroup>
  );
}

/** Each enabled provider's tightest plan window, since Prepare runs stop when one runs out. */
export function PlanHeadroomCard() {
  const plans = useQuery({
    queryKey: queryKeys.usagePlans,
    queryFn: () => fetchUsagePlans(),
    refetchInterval: 60_000,
  });

  const rows = (plans.data?.plans ?? []).flatMap(({ provider, windows }) => {
    const tightest = windows.reduce<(typeof windows)[number] | null>(
      (lowest, limit) =>
        !lowest || limit.remainingPercent < lowest.remainingPercent ? limit : lowest,
      null,
    );
    return tightest ? [{ provider, limit: tightest }] : [];
  });
  if (rows.length === 0) return null;

  return (
    <ul aria-label="Plan headroom" className="flex flex-col gap-1.5 px-2.5">
      {rows.map(({ provider, limit }) => {
        const percent = Math.round(limit.remainingPercent);
        const low = limit.remainingPercent < LOW_HEADROOM_PERCENT;
        const resetsIn = limit.resetsAt
          ? resetCountdown(Date.parse(limit.resetsAt) - plans.dataUpdatedAt)
          : null;
        return (
          <li
            key={provider}
            title={`${PROVIDER_LABELS[provider]} ${limit.label}: ${percent}% left${
              resetsIn ? `, resets in ${resetsIn}` : ""
            }`}
            className="flex h-5 items-center gap-2.5 text-xs"
          >
            <ProviderIcon provider={provider} />
            <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-accent">
              <span
                className={cn(
                  "block h-full rounded-full transition-[width] duration-500 ease-out",
                  low ? "bg-warning" : "bg-primary/80",
                )}
                style={{ width: `${limit.remainingPercent}%` }}
              />
            </span>
            <span
              className={cn(
                "w-8 shrink-0 text-right tabular-nums",
                low ? "text-warning-foreground" : "text-sidebar-muted-foreground",
              )}
            >
              {percent}%
            </span>
          </li>
        );
      })}
    </ul>
  );
}
