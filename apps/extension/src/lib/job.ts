import type { ExtensionApplication, ExtensionProfile, SourceId } from "@nightswatch/shared";
import type { FrameJob } from "./messages.js";

/** The resume's file name, which the employer sees: the candidate's name, never the job's. */
export function resumeFileName(profile: ExtensionProfile | null): string {
  const name = (profile?.fullName ?? "")
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return name ? `${name}-Resume.pdf` : "Resume.pdf";
}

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
    fileNames: application.resumePath ? { tailored_resume: resumeFileName(profile) } : {},
  };
}
