import { cn } from "@/lib/cn";
import type { KnowledgeDoc } from "@nightswatch/shared";
import { Check, FileText, Upload } from "lucide-react";
import { type ChangeEvent, type DragEvent, useRef, useState } from "react";

export interface ResumeStepProps {
  baseResume: KnowledgeDoc | null;
  isUploading: boolean;
  uploadError: string | null;
  onUploadFile: (file: File) => void;
}

export function ResumeStep({
  baseResume,
  isUploading,
  uploadError,
  onUploadFile,
}: ResumeStepProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    onUploadFile(file);
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) {
      return;
    }
    onUploadFile(file);
  };

  return (
    <div className="space-y-4 rounded-xl context-glass p-6">
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.docx,.tex,.txt,.md,application/pdf,text/plain"
        onChange={handleFileChange}
        className="hidden"
        aria-label="Upload base resume file"
      />

      <button
        type="button"
        disabled={isUploading}
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={cn(
          "flex w-full cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-6 py-16 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
          dragging
            ? "border-primary bg-accent"
            : "border-border bg-secondary/30 hover:border-input hover:bg-secondary/60",
        )}
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-card text-foreground">
          <Upload className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="space-y-1">
          <p className="text-base font-medium text-foreground">
            {isUploading
              ? "Uploading resume..."
              : baseResume
                ? "Drop a new resume here or click to replace"
                : "Drop your resume here or browse files"}
          </p>
          <p className="text-sm text-muted-foreground">PDF, DOCX, .tex, .md, or .txt up to 10 MB</p>
        </div>
      </button>

      {baseResume ? (
        <div className="flex items-center justify-between gap-3 px-2 py-2">
          <div className="flex min-w-0 items-center gap-3">
            <FileText className="h-5 w-5 shrink-0 text-info-foreground" aria-hidden="true" />
            <div className="min-w-0">
              <div className="truncate text-[15px] font-medium text-foreground">
                {baseResume.title}
              </div>
              <div className="text-xs text-muted-foreground">
                {baseResume.content.length.toLocaleString()} characters saved
              </div>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-success/30 bg-success-surface px-3 py-1 text-xs font-medium text-success-foreground">
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Uploaded
          </span>
        </div>
      ) : null}

      {uploadError ? (
        <p role="alert" className="text-center text-sm text-error-foreground">
          {uploadError}
        </p>
      ) : null}
    </div>
  );
}
