import {
  type OnboardingAgentRun,
  OnboardingAgentRunSchema,
  type OnboardingAgentStatus,
} from "@nightswatch/shared";
import { describe, expect, it } from "vitest";
import { onboardingAgentsPhase } from "./agents-phase";

function run(
  kind: OnboardingAgentRun["kind"],
  status: OnboardingAgentStatus | null,
): OnboardingAgentRun | null {
  const now = "2026-01-01T00:00:00.000Z";
  return status
    ? OnboardingAgentRunSchema.parse({
        id: kind,
        kind,
        title: kind,
        status,
        provider: null,
        model: null,
        startedAt: now,
        updatedAt: now,
      })
    : null;
}

describe("onboardingAgentsPhase", () => {
  it.each([
    [null, null, false, "configure"],
    [null, null, true, "running"],
    ["queued", null, false, "running"],
    ["succeeded", null, false, "running"],
    ["succeeded", "running", false, "running"],
    ["queued", "failed", false, "running"],
    ["succeeded", "succeeded", false, "ready"],
    ["succeeded", "failed", false, "ready"],
    ["succeeded", "succeeded", true, "running"],
  ] as const)(
    "with conversion %s, research %s and a start pending %s it is %s",
    (conversion, research, isStarting, phase) => {
      const agents = {
        conversion: run("resume_conversion", conversion),
        research: run("resume_research", research),
      };
      expect(onboardingAgentsPhase(agents, isStarting)).toBe(phase);
    },
  );
});
