import { cn } from "@/lib/cn";
import { buildCompanyLogoCandidates } from "@/lib/company-logo";
import { type ReactNode, createContext, useContext, useMemo, useState } from "react";

export const LogoVersionContext = createContext<string | undefined>(undefined);

function AvatarImage({ src, fallback }: { src: string; fallback: ReactNode }) {
  const [failed, setFailed] = useState(false);
  if (failed) return fallback;

  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-contain"
    />
  );
}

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
  const logoVersion = useContext(LogoVersionContext);
  const candidates = useMemo(
    () => buildCompanyLogoCandidates({ company, logoUrl, postingUrl, logoVersion }),
    [company, logoUrl, postingUrl, logoVersion],
  );
  const initial = company.trim().charAt(0).toUpperCase() || "?";

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-sidebar-row-active text-3xs font-semibold text-sidebar-foreground",
        className,
      )}
    >
      {candidates.reduceRight<ReactNode>(
        (fallback, src) => (
          <AvatarImage key={src} src={src} fallback={fallback} />
        ),
        initial,
      )}
    </span>
  );
}
