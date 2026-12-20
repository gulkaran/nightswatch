import type { RoutableStage } from "@nightswatch/shared";

export const STAGE_META: Readonly<Record<RoutableStage, { label: string }>> = {
  assistant: { label: "Raven Assistant" },
  extract_keywords: { label: "Keyword Extraction" },
  tailor_resume: { label: "Resume Tailoring" },
  draft_answers: { label: "Answer Drafting" },
  onboarding_conversion: { label: "Resume LaTeX Conversion" },
  onboarding_research: { label: "Profile Research" },
};
