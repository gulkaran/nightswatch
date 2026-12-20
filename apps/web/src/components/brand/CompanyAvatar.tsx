import { cn } from "@/lib/cn";
import { buildCompanyLogoCandidates } from "@/lib/company-logo";
import { createContext, useContext, useEffect, useMemo, useState } from "react";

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
  const candidates = useMemo(
    () => buildCompanyLogoCandidates({ company, logoUrl, postingUrl, logoVersion }),
    [company, logoUrl, postingUrl, logoVersion],
  );
  const candidatesKey = candidates.join("\0");
  const initial = company.trim().charAt(0).toUpperCase() || "?";

  const [state, setState] = useState<{ key: string; index: number; loadedSrc: string | null }>(
    () => {
      const index = firstUnfailedIndex(candidates);
      const active = index >= 0 ? (candidates[index] ?? null) : null;
      return {
        key: candidatesKey,
        index,
        loadedSrc: active && logoStatusCache.get(active) === "loaded" ? active : null,
      };
    },
  );

  // Sync synchronously during render when candidate list changes so cached misses never flash an <img>.
  const activeIndex = state.key === candidatesKey ? state.index : firstUnfailedIndex(candidates);
  const activeSrc = activeIndex >= 0 ? (candidates[activeIndex] ?? null) : null;
  const cachedStatus = activeSrc ? logoStatusCache.get(activeSrc) : undefined;
  const isLoaded =
    activeSrc !== null &&
    (cachedStatus === "loaded" || (state.key === candidatesKey && state.loadedSrc === activeSrc));

  useEffect(() => {
    if (state.key !== candidatesKey) {
      const index = firstUnfailedIndex(candidates);
      const nextSrc = index >= 0 ? (candidates[index] ?? null) : null;
      setState({
        key: candidatesKey,
        index,
        loadedSrc: nextSrc && logoStatusCache.get(nextSrc) === "loaded" ? nextSrc : null,
      });
    }
  }, [candidates, candidatesKey, state.key]);

  const handleLoad = () => {
    if (!activeSrc) return;
    rememberLogoStatus(activeSrc, "loaded");
    setState({ key: candidatesKey, index: activeIndex, loadedSrc: activeSrc });
  };

  const handleError = () => {
    if (!activeSrc) return;
    rememberLogoStatus(activeSrc, "failed");
    let nextIndex = -1;
    for (let i = activeIndex + 1; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      if (candidate && logoStatusCache.get(candidate) !== "failed") {
        nextIndex = i;
        break;
      }
    }
    const nextSrc = nextIndex >= 0 ? (candidates[nextIndex] ?? null) : null;
    setState({
      key: candidatesKey,
      index: nextIndex,
      loadedSrc: nextSrc && logoStatusCache.get(nextSrc) === "loaded" ? nextSrc : null,
    });
  };

  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-sidebar-row-active text-3xs font-semibold text-sidebar-foreground",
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
