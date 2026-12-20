import { SocialIcon } from "@/components/brand/SocialIcon";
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
    return <SocialIcon network="github" className={className} />;
  }

  if (kind === "linkedin" || host.endsWith("linkedin.com")) {
    return <SocialIcon network="linkedin" className={className} />;
  }

  if (host === "x.com" || host === "twitter.com") {
    return <SocialIcon network="x" className={className} />;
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
