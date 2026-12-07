import { describe, expect, it } from "vitest";
import { formatAgentElapsed } from "./OnboardingAgentCard";

describe("formatAgentElapsed", () => {
  it("formats sub-minute durations in seconds and longer durations in minutes and seconds", () => {
    expect(formatAgentElapsed(0)).toBe("0s");
    expect(formatAgentElapsed(999)).toBe("0s");
    expect(formatAgentElapsed(7_400)).toBe("7s");
    expect(formatAgentElapsed(60_000)).toBe("1m 0s");
    expect(formatAgentElapsed(132_000)).toBe("2m 12s");
  });
});
