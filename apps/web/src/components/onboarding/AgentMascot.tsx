import type { OnboardingAgentKind } from "@nightswatch/shared";

const MASCOTS: Record<OnboardingAgentKind, string> = {
  resume_conversion: "/agent-resume.png",
  resume_research: "/agent-research.png",
};

/** The crow that stands for one setup agent: editing the resume, or researching it. */
export function AgentMascot({ kind }: { kind: OnboardingAgentKind }) {
  return (
    <img
      src={MASCOTS[kind]}
      alt=""
      width={40}
      height={40}
      draggable={false}
      className="h-10 w-10 shrink-0 object-contain"
    />
  );
}
