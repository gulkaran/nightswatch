import { cn } from "@/lib/cn";
import type { OnboardingAgentSourceKind } from "@nightswatch/shared";
import { BookOpen, FileCode2, FileText, Globe } from "lucide-react";

function extractHostname(url: string | null): string {
  if (!url) {
    return "";
  }
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

export function SourceChipIcon({
  kind,
  url,
  className,
}: {
  kind: OnboardingAgentSourceKind;
  url: string | null;
  className?: string;
}) {
  const host = extractHostname(url);

  if (kind === "github" || host === "github.com" || host.endsWith(".github.io")) {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className={cn("h-3.5 w-3.5 shrink-0 text-foreground", className)}
        fill="currentColor"
      >
        <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.57.1.78-.25.78-.55v-2.16c-3.2.69-3.87-1.36-3.87-1.36-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.25.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.16 1.18a10.97 10.97 0 0 1 5.76 0c2.19-1.49 3.16-1.18 3.16-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.83 1.18 3.08 0 4.41-2.69 5.38-5.26 5.67.42.36.79 1.06.79 2.14v3.17c0 .31.21.66.79.55A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
      </svg>
    );
  }

  if (kind === "linkedin" || host.endsWith("linkedin.com")) {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className={cn("h-3.5 w-3.5 shrink-0 text-[#0A66C2]", className)}
        fill="currentColor"
      >
        <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.34V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.72v20.56C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.72V1.72C24 .77 23.2 0 22.22 0Z" />
      </svg>
    );
  }

  if (host === "x.com" || host === "twitter.com") {
    return (
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className={cn("h-3.5 w-3.5 shrink-0 text-foreground", className)}
        fill="currentColor"
      >
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231 5.45-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z" />
      </svg>
    );
  }

  if (kind === "resume") {
    return (
      <FileText
        className={cn("h-3.5 w-3.5 shrink-0 text-info-foreground", className)}
        aria-hidden="true"
      />
    );
  }

  if (kind === "doc") {
    return (
      <FileCode2
        className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground", className)}
        aria-hidden="true"
      />
    );
  }

  if (kind === "blog") {
    return (
      <BookOpen
        className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground", className)}
        aria-hidden="true"
      />
    );
  }

  return (
    <Globe
      className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground", className)}
      aria-hidden="true"
    />
  );
}
