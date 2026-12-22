import { resumeFileName } from "@nightswatch/shared";
import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { MobileApiClient } from "./api";

/** Downloads the tailored resume with this device's token, then opens the iOS share sheet. */
export async function openResumePdf(options: {
  client: MobileApiClient;
  applicationId: string;
  version: string;
  candidateName: string | undefined;
}): Promise<void> {
  const { client, applicationId, version, candidateName } = options;
  const folder = new Directory(Paths.cache, "resumes", encodeURIComponent(applicationId));
  folder.create({ intermediates: true, idempotent: true });
  const file = await File.downloadFileAsync(
    client.resumePdfUrl(applicationId, version),
    new File(folder, resumeFileName(candidateName)),
    { headers: client.buildAuthorizedHeaders(), idempotent: true },
  );
  await Sharing.shareAsync(file.uri, { mimeType: "application/pdf", UTI: "com.adobe.pdf" });
}
