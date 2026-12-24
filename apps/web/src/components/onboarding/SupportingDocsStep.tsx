import {
  Attachment,
  AttachmentIcon,
  AttachmentInfo,
  AttachmentMeta,
  AttachmentName,
  AttachmentRemove,
  formatFileSize,
} from "@/components/ui/attachment";
import { MagneticDropzone, formatUploadSuccessMessage } from "@/components/ui/magnetic-dropzone";
import type { KnowledgeDoc } from "@nightswatch/shared";
import { useEffect, useState } from "react";

const SUPPORTING_ACCEPT =
  ".pdf,.docx,.tex,.txt,.md,.markdown,.csv,.json,application/pdf,text/plain";
const SUPPORTING_EXTENSIONS = [
  ".pdf",
  ".docx",
  ".tex",
  ".txt",
  ".md",
  ".markdown",
  ".csv",
  ".json",
] as const;

export interface SupportingDocsStepProps {
  docs: readonly KnowledgeDoc[];
  isUploading: boolean;
  deletingId: string | null;
  error: string | null;
  lastUploadedTitles?: readonly string[];
  uploadSuccessPulse?: number;
  uploadErrorPulse?: number;
  onUploadFiles: (files: readonly File[]) => void;
  onDeleteDoc: (id: string) => void;
}

export function SupportingDocsStep({
  docs,
  isUploading,
  deletingId,
  error,
  lastUploadedTitles = [],
  uploadSuccessPulse = 0,
  uploadErrorPulse = 0,
  onUploadFiles,
  onDeleteDoc,
}: SupportingDocsStepProps) {
  const [pendingLabel, setPendingLabel] = useState<string | null>(null);
  const [fileSizesByTitle, setFileSizesByTitle] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!isUploading) {
      setPendingLabel(null);
    }
  }, [isUploading]);

  const handleFilesAccepted = (files: File[]) => {
    if (files.length === 0) {
      return;
    }
    setPendingLabel(
      files.length === 1
        ? `Uploading ${files[0]?.name ?? "file"}...`
        : `Uploading ${files.length} files...`,
    );
    setFileSizesByTitle((prev) => {
      const next = { ...prev };
      for (const file of files) {
        next[file.name] = file.size;
      }
      return next;
    });
    onUploadFiles(files);
  };

  const successMessage =
    lastUploadedTitles.length > 0 ? formatUploadSuccessMessage(lastUploadedTitles) : null;

  return (
    <div className="space-y-4">
      <MagneticDropzone
        accept={SUPPORTING_ACCEPT}
        acceptedExtensions={SUPPORTING_EXTENSIONS}
        multiple={true}
        isUploading={isUploading}
        uploadingLabel={pendingLabel ?? "Uploading..."}
        title="Drop supporting documents here or click to browse"
        subtitle="PDF, DOCX, .md, .txt, .tex, .csv, or .json · 10 MB limit · Multiple files"
        inputAriaLabel="Upload supporting documents"
        error={error}
        successMessage={successMessage}
        successPulse={uploadSuccessPulse}
        errorPulse={uploadErrorPulse}
        onFilesAccepted={handleFilesAccepted}
      />

      {/* The extra edge room keeps the scroll container from cutting off the chips' shadows. */}
      <div className="-mx-6 -mb-10 max-h-[168px] min-h-[100px] overflow-y-auto px-6 pb-10">
        {docs.length > 0 ? (
          <ul
            aria-label="Uploaded supporting documents"
            className="flex flex-wrap justify-center gap-2.5"
          >
            {docs.map((doc) => {
              const knownSize = fileSizesByTitle[doc.title];
              return (
                <li key={doc.id} className="max-w-full">
                  <Attachment className="max-w-[260px]">
                    <AttachmentIcon filename={doc.title} />
                    <AttachmentInfo>
                      <AttachmentName title={doc.title}>{doc.title}</AttachmentName>
                      <AttachmentMeta>
                        {knownSize !== undefined
                          ? formatFileSize(knownSize)
                          : `${doc.content.length.toLocaleString()} chars`}
                      </AttachmentMeta>
                    </AttachmentInfo>
                    <AttachmentRemove
                      aria-label={`Remove ${doc.title}`}
                      disabled={deletingId === doc.id}
                      onClick={() => onDeleteDoc(doc.id)}
                    />
                  </Attachment>
                </li>
              );
            })}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
