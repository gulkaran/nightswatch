import { useResolvedTheme } from "@/lib/appearance";
import { cn } from "@/lib/cn";
import { buildCompanyLogoCandidates } from "@/lib/company-logo";
import { createContext, useContext, useMemo, useState } from "react";

export const LogoVersionContext = createContext<string | undefined>(undefined);

type LogoLoadStatus = "loaded" | "failed";

const LOGO_CACHE_LIMIT = 2_000;
const logoStatusCache = new Map<string, LogoLoadStatus>();

function rememberLogoStatus(src: string, status: LogoLoadStatus): void {
  logoStatusCache.delete(src);
  logoStatusCache.set(src, status);
  if (logoStatusCache.size > LOGO_CACHE_LIMIT) {
    const oldest = logoStatusCache.keys().next().value;
    if (oldest !== undefined) {
      logoStatusCache.delete(oldest);
    }
  }
}

export function clearLogoStatusCache(): void {
  logoStatusCache.clear();
}

function firstUnfailedIndex(candidates: readonly string[]): number {
  return candidates.findIndex((src) => logoStatusCache.get(src) !== "failed");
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
  const theme = useResolvedTheme();
  const candidates = useMemo(
    () => buildCompanyLogoCandidates({ company, logoUrl, postingUrl, logoVersion, theme }),
    [company, logoUrl, postingUrl, logoVersion, theme],
  );
  const candidatesKey = candidates.join("\0");
  const initial = company.trim().charAt(0).toUpperCase() || "?";

  return (
    <CompanyAvatarSurface
      key={candidatesKey}
      candidates={candidates}
      initial={initial}
      className={className}
    />
  );
}

function CompanyAvatarSurface({
  candidates,
  initial,
  className,
}: {
  candidates: readonly string[];
  initial: string;
  className?: string;
}) {
  const [state, setState] = useState<{ index: number; loadedSrc: string | null }>(() => {
    const index = firstUnfailedIndex(candidates);
    const active = index >= 0 ? (candidates[index] ?? null) : null;
    return {
      index,
      loadedSrc: active && logoStatusCache.get(active) === "loaded" ? active : null,
    };
  });

  const activeSrc = state.index >= 0 ? (candidates[state.index] ?? null) : null;
  const cachedStatus = activeSrc ? logoStatusCache.get(activeSrc) : undefined;
  const isLoaded =
    activeSrc !== null && (cachedStatus === "loaded" || state.loadedSrc === activeSrc);

  const handleLoad = () => {
    if (!activeSrc) return;
    rememberLogoStatus(activeSrc, "loaded");
    setState({ index: state.index, loadedSrc: activeSrc });
  };

  const handleError = () => {
    if (!activeSrc) return;
    rememberLogoStatus(activeSrc, "failed");
    let nextIndex = -1;
    for (let i = state.index + 1; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      if (candidate && logoStatusCache.get(candidate) !== "failed") {
        nextIndex = i;
        break;
      }
    }
    const nextSrc = nextIndex >= 0 ? (candidates[nextIndex] ?? null) : null;
    setState({
      index: nextIndex,
      loadedSrc: nextSrc && logoStatusCache.get(nextSrc) === "loaded" ? nextSrc : null,
    });
  };

  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-sidebar-row-active text-3xs font-semibold text-sidebar-foreground",
        isLoaded &&
          "after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-black/8 dark:after:ring-white/12",
        className,
      )}
    >
      {!isLoaded ? <span>{initial}</span> : null}
      {activeSrc && cachedStatus !== "failed" ? (
        <img
          key={activeSrc}
          src={activeSrc}
          alt=""
          loading={isLoaded ? "eager" : "lazy"}
          referrerPolicy="no-referrer"
          onLoad={handleLoad}
          onError={handleError}
          className={cn(
            "absolute inset-0 h-full w-full object-contain",
            isLoaded ? "opacity-100" : "opacity-0",
          )}
        />
      ) : null}
    </span>
  );
}
