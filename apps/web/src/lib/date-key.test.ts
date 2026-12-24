import { describe, expect, it } from "vitest";
import {
  addDays,
  daysEndingOn,
  formatDateKeyInTimeZone,
  formatDay,
  isDateKey,
  startOfMonth,
  weekdayOf,
} from "./date-key";

describe("date keys", () => {
  it("accepts real calendar days only", () => {
    expect(isDateKey("2026-12-24")).toBe(true);
    expect(isDateKey("2028-02-29")).toBe(true);
    for (const value of [
      "2026-02-30",
      "2026-13-01",
      "2026-1-2",
      "2026-12-24T00:00",
      "",
      20261224,
    ]) {
      expect(isDateKey(value)).toBe(false);
    }
  });

  it("steps across months, years and DST changes", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
    expect(daysEndingOn("2027-01-01", 3)).toEqual(["2026-12-30", "2026-12-31", "2027-01-01"]);
    expect(startOfMonth("2026-12-24")).toBe("2026-12-01");
    expect(startOfMonth("2026-01-31", -1)).toBe("2025-12-01");
    expect(weekdayOf("2026-12-24")).toBe(4);
  });

  it("reads an instant as a day in the given time zone", () => {
    expect(formatDateKeyInTimeZone("2026-12-24T03:30:00.000Z", "America/Toronto")).toBe(
      "2026-12-23",
    );
    expect(formatDateKeyInTimeZone("2026-12-24T03:30:00.000Z", "Asia/Tokyo")).toBe("2026-12-24");
  });

  it("names the year only when it is not this one", () => {
    expect(formatDay("2026-12-24", "2026-12-31")).toBe("Dec 24");
    expect(formatDay("2025-12-24", "2026-12-31")).toBe("Dec 24, 2025");
  });
});
