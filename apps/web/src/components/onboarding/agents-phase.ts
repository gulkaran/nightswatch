import type { OnboardingAgentRun, OnboardingAgentsState } from "@nightswatch/shared";

/**
 * Where the profile step stands: picking models, waiting on the agents, or reviewing what
 * they found. Setup can move past the step only once it is `ready`.
 */
export type OnboardingAgentsPhase = "configure" | "running" | "ready";

function isFinished(run: OnboardingAgentRun | null): boolean {
  return run?.status === "succeeded" || run?.status === "failed";
}

export function onboardingAgentsPhase(
  agents: OnboardingAgentsState,
  isStarting: boolean,
): OnboardingAgentsPhase {
  if (isStarting) return "running";
  if (!agents.conversion && !agents.research) return "configure";
  return isFinished(agents.conversion) && isFinished(agents.research) ? "ready" : "running";
}
