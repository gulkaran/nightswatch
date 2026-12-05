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
