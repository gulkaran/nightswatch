import { cn } from "@/lib/cn";
import type { OnboardingAgentKind } from "@nightswatch/shared";

const MASCOTS: Record<OnboardingAgentKind, string> = {
  resume_conversion: "/agent-resume.png",
  resume_research: "/agent-research.png",
};

/** The crow that stands for one setup agent: editing the resume, or researching it. */
export function AgentMascot({
  kind,
  size = "default",
}: {
  kind: OnboardingAgentKind;
  size?: "default" | "sm";
}) {
  return (
    <img
      src={MASCOTS[kind]}
      alt=""
      width={40}
      height={40}
      draggable={false}
      className={cn("shrink-0 object-contain", size === "sm" ? "h-8 w-8" : "h-10 w-10")}
    />
  );
}
