const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

/** Compact relative age for dense rows: `now`, `8m`, `3h`, `2d`, `5w`, then a short date. */
export function formatRelativeTime(timestamp: string, now: Date = new Date()): string {
  const then = new Date(timestamp);
  const elapsed = now.getTime() - then.getTime();
  if (Number.isNaN(elapsed)) {
    return "";
  }
  if (elapsed < MINUTE_MS) {
    return "now";
  }
  if (elapsed < HOUR_MS) {
    return `${Math.floor(elapsed / MINUTE_MS)}m`;
  }
  if (elapsed < DAY_MS) {
    return `${Math.floor(elapsed / HOUR_MS)}h`;
  }
  if (elapsed < WEEK_MS) {
    return `${Math.floor(elapsed / DAY_MS)}d`;
  }
  if (elapsed < 8 * WEEK_MS) {
    return `${Math.floor(elapsed / WEEK_MS)}w`;
  }
  return then.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function formatRemotePolicy(raw: string): string | null {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower.length === 0 || lower === "unknown" || lower === "unspecified") {
    return null;
  }
  if (lower === "onsite" || lower === "on-site" || lower === "on_site") {
    return "On-site";
  }
  if (lower === "hybrid") {
    return "Hybrid";
  }
  if (lower === "remote") {
    return "Remote";
  }
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/** Formats location + remote policy as a single concise pill, e.g. "San Francisco, CA (Hybrid)". */
export function formatLocationPill(location: string, remotePolicy: string): string | null {
  const cleanLocation = location.trim();
  const policy = formatRemotePolicy(remotePolicy);
  if (cleanLocation && policy) {
    const lowerLocation = cleanLocation.toLowerCase();
    const lowerPolicy = policy.toLowerCase();
    const alreadyMentioned =
      lowerLocation.includes(lowerPolicy) ||
      (lowerPolicy === "on-site" && lowerLocation.includes("onsite"));
    return alreadyMentioned ? cleanLocation : `${cleanLocation} (${policy})`;
  }
  return cleanLocation || policy;
}
