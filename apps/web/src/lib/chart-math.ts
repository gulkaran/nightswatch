export interface Point {
  x: number;
  y: number;
}

export function monotonePath(points: readonly Point[]): string {
  const [first] = points;
  if (!first) return "";
  const slopes = monotoneSlopes(points);
  let path = `M${first.x},${first.y}`;
  for (let i = 1; i < points.length; i += 1) {
    const from = points[i - 1] as Point;
    const to = points[i] as Point;
    const third = (to.x - from.x) / 3;
    const fromSlope = slopes[i - 1] ?? 0;
    const toSlope = slopes[i] ?? 0;
    path += `C${from.x + third},${from.y + fromSlope * third} ${to.x - third},${to.y - toSlope * third} ${to.x},${to.y}`;
  }
  return path;
}

function monotoneSlopes(points: readonly Point[]): number[] {
  const secants = points.slice(1).map((point, index) => {
    const previous = points[index] as Point;
    return { width: point.x - previous.x, slope: (point.y - previous.y) / (point.x - previous.x) };
  });
  return points.map((_, index) => {
    const before = secants[index - 1];
    const after = secants[index];
    if (!before || !after) return (before ?? after)?.slope ?? 0;
    if (before.slope * after.slope <= 0) return 0;
    const blended =
      (before.slope * after.width + after.slope * before.width) / (before.width + after.width);
    const limit = Math.min(Math.abs(before.slope), Math.abs(after.slope), Math.abs(blended) / 2);
    return 2 * Math.sign(blended) * limit;
  });
}

export function apportion(weights: readonly number[], slots: number): number[] {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const shares = weights.map((weight) => Number(weight > 0));
  if (total === 0) return shares;
  for (let used = shares.filter(Boolean).length; used < slots; used += 1) {
    let neediest = 0;
    let widestGap = Number.NEGATIVE_INFINITY;
    weights.forEach((weight, index) => {
      const gap = (weight / total) * slots - (shares[index] ?? 0);
      if (gap > widestGap) {
        widestGap = gap;
        neediest = index;
      }
    });
    shares[neediest] = (shares[neediest] ?? 0) + 1;
  }
  return shares;
}
