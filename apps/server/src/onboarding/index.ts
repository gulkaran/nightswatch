export {
  buildConvertResumeSystemPrompt,
  buildConvertResumeUserPrompt,
} from "./convert-prompt.js";
export {
  type RunOnboardingConversionInput,
  runOnboardingResumeConversion,
} from "./convert-resume.js";
export {
  type OnboardingAgentsManager,
  type OnboardingAgentsManagerOptions,
  type StartOnboardingAgentsOptions,
  createOnboardingAgentsManager,
} from "./manager.js";
export {
  type SelectedOnboardingProvider,
  selectOnboardingProvider,
} from "./provider-select.js";
export {
  type RunOnboardingResearchInput,
  runOnboardingProfileResearch,
} from "./research-profile.js";
export { ONBOARDING_RESEARCH_SYSTEM_PROMPT } from "./research-prompt.js";
export {
  type ResearchPage,
  extractResearchHtml,
  publicResearchAddress,
  publicResearchUrl,
  readResearchPage,
} from "./research-web.js";
