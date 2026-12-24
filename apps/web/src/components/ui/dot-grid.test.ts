import { describe, expect, it } from "vitest";
import { forEachDotInRing } from "./dot-grid";

const GRID = { width: 766, height: 212 };

function dotsIn(ring: { x: number; y: number; inner: number; outer: number }): string[] {
  const dots: string[] = [];
  forEachDotInRing(GRID, ring, (x, y) => dots.push(`${x},${y}`));
  return dots;
}

const everyDot = dotsIn({ x: 0, y: 0, inner: 0, outer: 10_000 }).map((dot) => {
  const [x = 0, y = 0] = dot.split(",").map(Number);
  return { x, y };
});

describe("forEachDotInRing", () => {
  it("covers the whole field on a 15px pitch when the ring does", () => {
    expect(everyDot).toHaveLength(51 * 14);
    expect(Math.min(...everyDot.map((dot) => dot.x))).toBeLessThan(15);
    expect(Math.max(...everyDot.map((dot) => dot.x))).toBeGreaterThan(GRID.width - 15);
  });

  it.each([
    { name: "a pointer near the left edge", ring: { x: 8, y: 100, inner: 0, outer: 105 } },
    { name: "a wave that has left the origin", ring: { x: 383, y: 106, inner: 60, outer: 250 } },
    { name: "a wave past the bottom right", ring: { x: 20, y: 20, inner: 600, outer: 980 } },
  ])("visits exactly the dots inside $name", ({ ring }) => {
    const expected = everyDot
      .filter((dot) => {
        const distance = Math.hypot(dot.x - ring.x, dot.y - ring.y);
        return distance < ring.outer && (ring.inner === 0 || distance > ring.inner);
      })
      .map((dot) => `${dot.x},${dot.y}`);
    expect(expected.length).toBeGreaterThan(0);
    expect(dotsIn(ring)).toEqual(expected);
  });
});
