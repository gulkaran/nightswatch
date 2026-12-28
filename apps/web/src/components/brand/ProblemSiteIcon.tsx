import { cn } from "@/lib/cn";

const SITE_LABELS = { leetcode: "LeetCode", neetcode: "NeetCode" } as const;

export type ProblemSite = keyof typeof SITE_LABELS;

/** The practice site a problem link points to, or null for any other host. */
export function parseProblemSite(url: string): { site: ProblemSite; label: string } | null {
  const host = URL.parse(url)?.hostname ?? "";
  const site = /(?:^|\.)(leetcode|neetcode)\.(?:com|cn|io)$/.exec(host)?.[1] as
    | ProblemSite
    | undefined;
  return site ? { site, label: SITE_LABELS[site] } : null;
}

/** The brand mark for a practice site. LeetCode's dark stroke follows the text color. */
export function ProblemSiteIcon({ site, className }: { site: ProblemSite; className?: string }) {
  if (site === "neetcode") {
    return (
      <svg viewBox="0 0 512 512" aria-hidden="true" className={cn("size-4 shrink-0", className)}>
        <rect width="512" height="512" rx="112" fill="#6161FF" />
        <path
          fill="#FFF"
          fillRule="evenodd"
          d="M397 115c-57 0-127 20-182 80-30 30-55 67-67 102l74 68c36-15 73-43 103-75 50-55 72-120 72-175ZM292 173a45 45 0 1 0 0 90 45 45 0 0 0 0-90Z"
        />
        <path
          fill="#FFF"
          d="M190 190c-45 2-85 15-115 50 25 0 43 10 60 25 13-25 30-50 55-75ZM320 320c2 45-15 85-48 118 0-26-10-43-24-60 27-16 52-35 72-58ZM145 330l37 38c-14 24-42 39-75 39 0-32 11-62 38-77Z"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 95 111" aria-hidden="true" className={cn("size-4 shrink-0", className)}>
      <path
        fill="#FFA116"
        d="M68.006 83.066c2.494-2.49 6.53-2.483 9.016.015 2.486 2.498 2.48 6.542-.014 9.032L65.935 103.17c-10.216 10.2-26.875 10.349-37.263.343-.06-.057-4.686-4.593-19.945-19.556-10.152-9.954-11.164-25.882-1.61-36.11l17.811-19.073c9.481-10.152 26.959-11.262 37.8-2.495l16.177 13.083c2.74 2.216 3.167 6.236.956 8.98-2.212 2.745-6.226 3.174-8.966.958L54.718 36.217c-5.669-4.585-15.587-3.955-20.479 1.284L16.427 56.573c-4.65 4.98-4.141 13 1.219 18.256l19.851 19.465c5.4 5.202 14.133 5.124 19.436-.17l11.073-11.058Z"
      />
      <path
        className="fill-icon-muted"
        d="M41.107 72.001c-3.521 0-6.376-2.859-6.376-6.386 0-3.527 2.855-6.386 6.376-6.386h47.018c3.52 0 6.375 2.859 6.375 6.386 0 3.527-2.855 6.386-6.375 6.386H41.107Z"
      />
      <path
        className="fill-foreground"
        d="M49.912 2.023c2.405-2.575 6.44-2.71 9.01-.3 2.572 2.41 2.706 6.451.301 9.027L16.428 56.573c-4.651 4.979-4.142 13 1.217 18.256l19.764 19.38c2.516 2.467 2.56 6.511.096 9.031-2.463 2.52-6.5 2.564-9.016.097L8.726 83.957c-10.151-9.955-11.163-25.883-1.61-36.11L49.913 2.023Z"
      />
    </svg>
  );
}
