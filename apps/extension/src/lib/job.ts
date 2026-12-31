import {
  type ExtensionApplication,
  type ExtensionProfile,
  type ResumeDocument,
  type SourceId,
  profileLinks,
  resumeFileName,
} from "@nightswatch/shared";
import type { FrameJob } from "./messages.js";

/** What every frame of the tab reads and fills the application with. */
export function frameJob(
  application: ExtensionApplication,
  source: SourceId,
  profile: ExtensionProfile | null,
  resume?: ResumeDocument | null,
): FrameJob {
  const employmentCount = resume
    ? resume.experience.reduce((sum, exp) => sum + exp.roles.length, 0)
    : 0;
  const educationCount = Math.max(profile?.education?.length ?? 0, resume?.education.length ?? 0);
  return {
    applicationId: application.id,
    source,
    linkCount: profile ? profileLinks(profile).length : 0,
    ...(employmentCount > 0 ? { employmentCount } : {}),
    ...(educationCount > 0 ? { educationCount } : {}),
    fields: application.fields.map(({ field, answer }) => ({ field, answer })),
    fileNames: application.resumePath ? { tailored_resume: resumeFileName(profile?.fullName) } : {},
  };
}
