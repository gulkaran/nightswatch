import {
  type ExtensionApplication,
  type ExtensionProfile,
  type SourceId,
  resumeFileName,
} from "@nightswatch/shared";
import type { FrameJob } from "./messages.js";

/** What every frame of the tab reads and fills the application with. */
export function frameJob(
  application: ExtensionApplication,
  source: SourceId,
  profile: ExtensionProfile | null,
): FrameJob {
  return {
    applicationId: application.id,
    source,
    fields: application.fields.map(({ field, answer }) => ({ field, answer })),
    fileNames: application.resumePath ? { tailored_resume: resumeFileName(profile?.fullName) } : {},
  };
}
