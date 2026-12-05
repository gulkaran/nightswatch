import { ProviderIcon } from "@/components/brand/ProviderIcon";
import { cn } from "@/lib/cn";
import { formatRelativeTime } from "@/lib/time";
import type {
  ApplicationLatestStep,
  ApplicationSummary,
  NeedsInputReason,
  PipelineStage,
} from "@nightswatch/shared";
import { Link } from "@tanstack/react-router";
import { type VariantProps, cva } from "class-variance-authority";
import { CheckCircle2, Hand, Loader2, XCircle } from "lucide-react";
import type { AnchorHTMLAttributes, HTMLAttributes, ReactNode } from "react";

/* ---------------------------------------------------------------------------
 * Visual slots
 * ------------------------------------------------------------------------- */

const applicationRowVariants = cva(
  "group flex min-w-0 rounded-lg text-left text-sidebar-foreground transition-colors",
  {
    variants: {
      density: {
        card: "flex-col gap-1 px-2.5 py-2",
        compact: "items-center gap-2 px-2.5 py-1.5",
      },
      active: {
        true: "bg-sidebar-row-active",
        false: "hover:bg-sidebar-row-hover",
      },
    },
    defaultVariants: {
      density: "card",
      active: false,
    },
  },
);

type ApplicationRowRootProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> &
  VariantProps<typeof applicationRowVariants> & {
    applicationId: string;
    className?: string;
  };

export function ApplicationRowRoot({
  applicationId,
  density,
  active,
  className,
  ...props
}: ApplicationRowRootProps) {
  return (
    <Link
      to="/apps/$id"
      params={{ id: applicationId }}
      aria-current={active ? "page" : undefined}
      className={cn(applicationRowVariants({ density, active }), className)}
      {...props}
    />
  );
}

export function ApplicationRowLine({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex min-w-0 items-center gap-2", className)} {...props} />;
}

export function ApplicationRowTitle({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn("min-w-0 flex-1 truncate text-[13px] text-sidebar-foreground", className)}
      {...props}
    />
  );
}

export function ApplicationRowMeta({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn("min-w-0 truncate text-xs text-sidebar-muted-foreground", className)}
      {...props}
    />
  );
}

export function ApplicationRowTime({
  timestamp,
  className,
}: {
  timestamp: string;
  className?: string;
}) {
  return (
    <time
      dateTime={timestamp}
      title={new Date(timestamp).toLocaleString()}
      className={cn(
        "ml-auto shrink-0 text-2xs tabular-nums text-sidebar-muted-foreground",
        className,
      )}
    >
      {formatRelativeTime(timestamp)}
    </time>
  );
}

export function CompanyAvatar({
  company,
  logoUrl,
  className,
}: {
  company: string;
  logoUrl: string | null;
  className?: string;
}) {
  // TODO: Resolve company logos through the Hunter free logo API
  // (https://logos.hunter.io/<domain>) once postings carry a company domain.
  const initial = company.trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-sidebar-row-active text-3xs font-semibold text-sidebar-foreground",
        className,
      )}
    >
      {logoUrl ? <img src={logoUrl} alt="" className="h-full w-full object-cover" /> : initial}
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * Status copy
 * ------------------------------------------------------------------------- */

type StatusTone = "attention" | "progress" | "done" | "failed";

interface ApplicationStatusLabel {
  text: string;
  tone: StatusTone;
}

function describeNeedsInput(reason: NeedsInputReason | null): ApplicationStatusLabel {
  switch (reason) {
    case null:
    case "approval_required":
      return { text: "Ready for your approval", tone: "attention" };
    case "blocker_captcha":
      return { text: "Blocked by CAPTCHA", tone: "attention" };
    case "blocker_auth":
      return { text: "Sign-in required", tone: "attention" };
    case "blocker_missing_info":
      return { text: "Missing information", tone: "attention" };
    case "blocker_submission_error":
      return { text: "Submission failed", tone: "failed" };
    default: {
      const _exhaustive: never = reason;
      return _exhaustive;
    }
  }
}

const STAGE_COPY: Record<PipelineStage, { running: string; done: string }> = {
  discover: { running: "Discovering posting", done: "Posting discovered" },
  filter: { running: "Checking fit", done: "Fit confirmed" },
  extract_keywords: { running: "Extracting keywords", done: "Keywords extracted" },
  tailor_resume: { running: "Tailoring resume", done: "Resume tailored" },
  autofill: { running: "Drafting application answers", done: "Application answers drafted" },
  submit: { running: "Submitting application", done: "Application submitted" },
};

function describeStep(step: ApplicationLatestStep): ApplicationStatusLabel {
  const copy = STAGE_COPY[step.stage];
  switch (step.status) {
    case "pending":
    case "running":
      return { text: copy.running, tone: "progress" };
    case "succeeded":
    case "skipped":
      return { text: copy.done, tone: "done" };
    case "failed":
      return { text: `${copy.running} failed`, tone: "failed" };
    default: {
      const _exhaustive: never = step.status;
      return _exhaustive;
    }
  }
}

export function describeApplicationStatus(
  application: ApplicationSummary,
): ApplicationStatusLabel | null {
  if (application.status === "needs_input") {
    return describeNeedsInput(application.needsInputReason);
  }
  if (application.latestStep) {
    return describeStep(application.latestStep);
  }
  if (application.status === "working") {
    return { text: "Queued", tone: "progress" };
  }
  return null;
}

const TONE_ICONS: Record<StatusTone, ReactNode> = {
  attention: <Hand className="h-3.5 w-3.5 text-warning" aria-hidden="true" />,
  progress: <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />,
  done: <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />,
  failed: <XCircle className="h-3.5 w-3.5 text-error" aria-hidden="true" />,
};

export function ApplicationRowStatus({ label }: { label: ApplicationStatusLabel }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-sidebar-muted-foreground">
      {TONE_ICONS[label.tone]}
      <span className="truncate">{label.text}</span>
    </span>
  );
}

/* ---------------------------------------------------------------------------
 * Composed rows
 * ------------------------------------------------------------------------- */

/** Full card row: company line, job title, and pipeline state with provider mark. */
export function ApplicationCardRow({
  application,
  active,
}: {
  application: ApplicationSummary;
  active: boolean;
}) {
  const status = describeApplicationStatus(application);
  const provider = application.latestStep?.provider ?? null;
  return (
    <ApplicationRowRoot applicationId={application.id} active={active} density="card">
      <ApplicationRowLine>
        <CompanyAvatar company={application.company} logoUrl={application.companyLogoUrl} />
        <ApplicationRowMeta>{application.company}</ApplicationRowMeta>
        <ApplicationRowTime timestamp={application.updatedAt} />
      </ApplicationRowLine>
      <ApplicationRowTitle>{application.title}</ApplicationRowTitle>
      {status || provider ? (
        <ApplicationRowLine>
          {status ? <ApplicationRowStatus label={status} /> : null}
          {provider ? (
            <ProviderIcon provider={provider} className="ml-auto text-sidebar-muted-foreground" />
          ) : null}
        </ApplicationRowLine>
      ) : null}
    </ApplicationRowRoot>
  );
}

/** One-line settled row: logo, job title, time. */
export function ApplicationCompactRow({
  application,
  active,
}: {
  application: ApplicationSummary;
  active: boolean;
}) {
  return (
    <ApplicationRowRoot
      applicationId={application.id}
      active={active}
      density="compact"
      title={`${application.company} · ${application.title}`}
    >
      <CompanyAvatar company={application.company} logoUrl={application.companyLogoUrl} />
      <ApplicationRowTitle className="text-sidebar-muted-foreground group-hover:text-sidebar-foreground">
        {application.title}
      </ApplicationRowTitle>
      <ApplicationRowTime timestamp={application.submittedAt ?? application.updatedAt} />
    </ApplicationRowRoot>
  );
}
