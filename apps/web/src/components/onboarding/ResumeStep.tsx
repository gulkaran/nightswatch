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
import { type ReactNode, useEffect, useRef, useState } from "react";

const RESUME_ACCEPT = ".pdf,.docx,.tex,.txt,.md,.markdown,application/pdf,text/plain";
const RESUME_EXTENSIONS = [".pdf", ".docx", ".tex", ".txt", ".md", ".markdown"] as const;

export interface ResumeStepProps {
  baseResume: KnowledgeDoc | null;
  isUploading: boolean;
  isDeleting?: boolean;
  uploadError: string | null;
  uploadSuccessPulse?: number;
  uploadErrorPulse?: number;
  onUploadFile: (file: File) => void;
  onDeleteResume?: () => void;
  /** Chooses the model the conversion and research agents run on, or null when none is ready. */
  agentModelPicker?: ReactNode;
}

export function ResumeStep({
  baseResume,
  isUploading,
  isDeleting = false,
  uploadError,
  uploadSuccessPulse = 0,
  uploadErrorPulse = 0,
  onUploadFile,
  onDeleteResume,
  agentModelPicker = null,
}: ResumeStepProps) {
  const [pendingFileName, setPendingFileName] = useState<string | null>(null);
  const [fileSizesByName, setFileSizesByName] = useState<Record<string, number>>({});
  const lastSizeRef = useRef<{ name: string; size: number } | null>(null);

  useEffect(() => {
    if (!isUploading) {
      setPendingFileName(null);
    }
  }, [isUploading]);

  useEffect(() => {
    if (baseResume && lastSizeRef.current) {
      const { name, size } = lastSizeRef.current;
      if (baseResume.title === name || baseResume.title.includes(name)) {
        setFileSizesByName((prev) =>
          prev[baseResume.id] === size ? prev : { ...prev, [baseResume.id]: size },
        );
      }
    }
  }, [baseResume]);

  const handleFilesAccepted = (files: File[]) => {
    const file = files[0];
    if (!file) {
      return;
    }
    setPendingFileName(file.name);
    lastSizeRef.current = { name: file.name, size: file.size };
    onUploadFile(file);
  };

  const successMessage = baseResume ? formatUploadSuccessMessage([baseResume.title]) : null;
  const knownSize = baseResume ? fileSizesByName[baseResume.id] : undefined;

  return (
    <div className="space-y-4">
      <MagneticDropzone
        accept={RESUME_ACCEPT}
        acceptedExtensions={RESUME_EXTENSIONS}
        multiple={false}
        isUploading={isUploading}
        uploadingLabel={pendingFileName ? `Uploading ${pendingFileName}...` : "Uploading resume..."}
        title={
          baseResume
            ? "Drop a new resume here or click to replace"
            : "Drop your resume here or click to browse"
        }
        subtitle="PDF, DOCX, .tex, .md, or .txt · 10 MB limit"
        inputAriaLabel="Upload base resume file"
        error={uploadError}
        successMessage={successMessage}
        successPulse={uploadSuccessPulse}
        errorPulse={uploadErrorPulse}
        onFilesAccepted={handleFilesAccepted}
      />

      {baseResume ? (
        <div className="flex justify-center pt-1">
          <Attachment className="max-w-full sm:max-w-md">
            <AttachmentIcon filename={baseResume.title} />
            <AttachmentInfo>
              <AttachmentName title={baseResume.title}>{baseResume.title}</AttachmentName>
              <AttachmentMeta>
                {knownSize !== undefined
                  ? formatFileSize(knownSize)
                  : `${baseResume.content.length.toLocaleString()} chars`}
              </AttachmentMeta>
            </AttachmentInfo>
            {onDeleteResume ? (
              <AttachmentRemove
                aria-label={`Remove ${baseResume.title}`}
                disabled={isDeleting || isUploading}
                onClick={onDeleteResume}
              />
            ) : null}
          </Attachment>
        </div>
      ) : null}

      <div className="flex items-center justify-center gap-1 text-[13px] text-muted-foreground">
        {agentModelPicker ? (
          <>
            <span>Setup agents run on</span>
            {agentModelPicker}
          </>
        ) : (
          <span>Sign in to a provider in step 1 to run the setup agents.</span>
        )}
      </div>
    </div>
  );
}
