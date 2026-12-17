import type { RoutableStage } from "@nightswatch/shared";

export const STAGE_META: Readonly<Record<RoutableStage, { label: string; description: string }>> = {
  assistant: {
    label: "Raven Assistant",
    description:
      "Answers iMessage questions about your job search with read-only access to Nightswatch.",
  },
  extract_keywords: {
    label: "Keyword Extraction",
    description: "Fast model to highlight matched and missing skills on each posting.",
  },
  tailor_resume: {
    label: "Resume Tailoring",
    description: "Agentic LaTeX editing loop with Tectonic PDF layout validation.",
  },
  draft_answers: {
    label: "Answer Drafting",
    description: "Drafts the form answers the candidate profile can't answer on its own.",
  },
  onboarding_conversion: {
    label: "Resume LaTeX Conversion",
    description: "Converts uploaded base resumes into the canonical LaTeX template.",
  },
  onboarding_research: {
    label: "Profile Research",
    description: "Extracts verified candidate facts from GitHub, portfolio, and docs.",
  },
};
