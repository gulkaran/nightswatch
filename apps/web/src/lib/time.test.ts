import { formatRelativeTime } from "@nightswatch/shared";
import { describe, expect, it } from "vitest";

const NOW = new Date("2026-12-05T12:00:00Z");

describe("formatRelativeTime", () => {
  it("formats compact relative ages", () => {
    expect(formatRelativeTime("2026-12-05T11:59:30Z", NOW)).toBe("now");
    expect(formatRelativeTime("2026-12-05T11:52:00Z", NOW)).toBe("8m");
    expect(formatRelativeTime("2026-12-05T09:00:00Z", NOW)).toBe("3h");
    expect(formatRelativeTime("2026-12-03T12:00:00Z", NOW)).toBe("2d");
    expect(formatRelativeTime("2026-11-14T12:00:00Z", NOW)).toBe("3w");
  });

  it("treats future timestamps as now and invalid input as empty", () => {
    expect(formatRelativeTime("2026-12-05T12:05:00Z", NOW)).toBe("now");
    expect(formatRelativeTime("not-a-date", NOW)).toBe("");
  });
});
