import { cn } from "@/lib/cn";
import { buildCompanyLogoCandidates } from "@/lib/company-logo";
import { useMemo, useState } from "react";

export function CompanyAvatar({
  company,
  logoUrl,
  postingUrl,
  className,
}: {
  company: string;
  logoUrl?: string | null;
  postingUrl?: string | null;
  className?: string;
}) {
  const candidates = useMemo(
    () => buildCompanyLogoCandidates({ company, logoUrl, postingUrl }),
    [company, logoUrl, postingUrl],
  );
  const candidateKey = candidates.join("|");
  const [failedState, setFailedState] = useState<{ key: string; index: number }>({
    key: candidateKey,
    index: 0,
  });

  const activeIndex = failedState.key === candidateKey ? failedState.index : 0;
  const currentSrc = candidates[activeIndex] ?? null;
  const initial = company.trim().charAt(0).toUpperCase() || "?";

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-sidebar-row-active text-3xs font-semibold text-sidebar-foreground",
        className,
      )}
    >
      {currentSrc ? (
        <img
          key={currentSrc}
          src={currentSrc}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() =>
            setFailedState({
              key: candidateKey,
              index: activeIndex + 1,
            })
          }
          className="h-full w-full object-contain"
        />
      ) : (
        initial
      )}
    </span>
  );
}
