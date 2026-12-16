export function formatCompactTokens(tokens: number): string {
  if (tokens >= 1_000_000_000) {
    const scaled = tokens / 1_000_000_000;
    return `${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}B`;
  }
  if (tokens >= 1_000_000) {
    const scaled = tokens / 1_000_000;
    return `${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}M`;
  }
  if (tokens >= 1_000) {
    const scaled = tokens / 1_000;
    return `${scaled >= 100 ? scaled.toFixed(0) : scaled >= 10 ? scaled.toFixed(1) : scaled.toFixed(2)}K`;
  }
  return new Intl.NumberFormat().format(tokens);
}
