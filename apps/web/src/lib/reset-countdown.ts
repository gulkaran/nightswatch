/** Compact time until a plan window resets, such as `3h 12m` or `2d 4h`. */
export function resetCountdown(remainingMs: number) {
  if (remainingMs <= 0) return "Now";
  if (remainingMs < 60_000) return "<1m";
  const minutes = Math.floor(remainingMs / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}
