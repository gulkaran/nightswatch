const DOT_SPACING = 15;
const DOT_RADIUS = 1.05;
const EDGE_MARGIN = 2;

export interface GridSize {
  width: number;
  height: number;
}

/** Position of the first dot on one axis, so the last dot sits as far from its edge. */
function firstDot(length: number): number {
  return ((length % DOT_SPACING) + DOT_SPACING) / 2;
}

/**
 * Visits the dots whose distance from a point is within `inner` and `outer`. Only the ring's
 * bounding box is walked, so a small ring costs the same on a large grid.
 */
export function forEachDotInRing(
  grid: GridSize,
  ring: { x: number; y: number; inner: number; outer: number },
  visit: (x: number, y: number, distance: number) => void,
): void {
  const originX = firstDot(grid.width);
  const originY = firstDot(grid.height);
  const startX = Math.max(0, Math.ceil((ring.x - ring.outer - originX) / DOT_SPACING));
  const startY = Math.max(0, Math.ceil((ring.y - ring.outer - originY) / DOT_SPACING));
  const endX = Math.min(grid.width - EDGE_MARGIN, ring.x + ring.outer);
  const endY = Math.min(grid.height - EDGE_MARGIN, ring.y + ring.outer);
  const innerSquared = ring.inner > 0 ? ring.inner * ring.inner : -1;
  const outerSquared = ring.outer * ring.outer;

  for (let y = originY + startY * DOT_SPACING; y < endY; y += DOT_SPACING) {
    const dy = y - ring.y;
    for (let x = originX + startX * DOT_SPACING; x < endX; x += DOT_SPACING) {
      const dx = x - ring.x;
      const squared = dx * dx + dy * dy;
      if (squared > innerSquared && squared < outerSquared) {
        visit(x, y, Math.sqrt(squared));
      }
    }
  }
}

export function drawDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  growth: number,
  alpha: number,
): void {
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(x, y, DOT_RADIUS + growth, 0, Math.PI * 2);
  ctx.fill();
}

/** Paints the whole grid at full opacity. The caller fades it when it draws the canvas. */
export function renderDotGrid(
  canvas: HTMLCanvasElement,
  grid: GridSize,
  dpr: number,
  color: string,
): void {
  canvas.width = Math.round(grid.width * dpr);
  canvas.height = Math.round(grid.height * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }
  ctx.scale(dpr, dpr);
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let y = firstDot(grid.height); y < grid.height - EDGE_MARGIN; y += DOT_SPACING) {
    for (let x = firstDot(grid.width); x < grid.width - EDGE_MARGIN; x += DOT_SPACING) {
      ctx.moveTo(x + DOT_RADIUS, y);
      ctx.arc(x, y, DOT_RADIUS, 0, Math.PI * 2);
    }
  }
  ctx.fill();
}
