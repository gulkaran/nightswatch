import { describe, expect, it } from "vitest";
import { apportion, monotonePath } from "./chart-math";

describe("apportion", () => {
  it("fills every slot in proportion", () => {
    expect(apportion([1, 1, 2], 28)).toEqual([7, 7, 14]);
  });

  it("keeps a slot for a tiny share and none for an empty one", () => {
    const shares = apportion([1, 0, 1, 402, 4806], 28);
    expect(shares.slice(0, 3)).toEqual([1, 0, 1]);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBe(28);
  });

  it("gives out nothing when there is nothing to share", () => {
    expect(apportion([0, 0], 28)).toEqual([0, 0]);
  });
});

describe("monotonePath", () => {
  it("never leaves the range of neighbouring points", () => {
    const ys = [100, 100, 20, 60, 100, 100, 0];
    const path = monotonePath(ys.map((y, x) => ({ x, y })));
    const segments = path
      .slice(1)
      .split("C")
      .map((part) => part.split(" ").map((pair) => Number(pair.split(",")[1])));
    segments.slice(1).forEach((controls, index) => {
      const low = Math.min(ys[index] as number, ys[index + 1] as number);
      const high = Math.max(ys[index] as number, ys[index + 1] as number);
      for (const y of controls) {
        expect(y).toBeGreaterThanOrEqual(low - 1e-9);
        expect(y).toBeLessThanOrEqual(high + 1e-9);
      }
    });
  });

  it("handles empty and single-point series", () => {
    expect(monotonePath([])).toBe("");
    expect(monotonePath([{ x: 0, y: 5 }])).toBe("M0,5");
  });
});
