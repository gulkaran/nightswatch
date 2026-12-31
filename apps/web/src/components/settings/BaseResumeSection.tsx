import { ResumePdfPreview } from "@/components/ResumePdfPreview";
import { ThinkingGridIcon } from "@/components/ThinkingGridIcon";
import {
  AgentRunSteps,
  agentProgressLabel,
  useAgentElapsedMs,
} from "@/components/onboarding/AgentRunSteps";
import { resolveAgentModel } from "@/components/onboarding/agent-model";
import {
  AttachmentIcon,
  AttachmentInfo,
  AttachmentMeta,
  AttachmentName,
} from "@/components/ui/attachment";
import { Button } from "@/components/ui/button";
import { validateUploadFiles } from "@/components/ui/magnetic-dropzone";
import { API_ENDPOINTS } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatAgentElapsed } from "@/lib/format-elapsed";
import type { KnowledgeDoc, OnboardingAgentRun, ProviderHealth } from "@nightswatch/shared";
import { AlertCircle, ChevronDown, FileText, RotateCcw, Upload } from "lucide-react";
import { type DragEvent, useId, useRef, useState } from "react";
import { ModelPickerPopover, type ModelPickerValue } from "./ModelPickerPopover";
import { SettingsSection } from "./SettingsPrimitives";

export type BaseResumeViewState =
  | { kind: "empty" }
  | { kind: "converting"; filename: string; run: OnboardingAgentRun }
  | { kind: "failed"; filename: string; run: OnboardingAgentRun }
  | { kind: "ready"; filename: string; updatedAt: string; run: OnboardingAgentRun | null };

function resolveViewState(
  baseResume: KnowledgeDoc | null,
  run: OnboardingAgentRun | null,
): BaseResumeViewState {
  if (!baseResume) return { kind: "empty" };
  const filename = baseResume.title;
  switch (run?.status) {
    case "queued":
    case "running":
      return { kind: "converting", filename, run };
    case "failed":
      return { kind: "failed", filename, run };
    default:
      return { kind: "ready", filename, updatedAt: baseResume.updatedAt, run };
  }
}

export interface BaseResumeSectionProps {
  baseResume: KnowledgeDoc | null;
  conversion: OnboardingAgentRun | null;
  /** The saved route for resume conversion, which seeds the retry model. */
  conversionRoute: ModelPickerValue | null;
  providers: readonly ProviderHealth[];
  isUploading: boolean;
  isRetrying: boolean;
  /** Why the last upload or retry request was refused. */
  error: string | null;
  onReplaceBaseResume: (file: File) => void;
  onRetryConversion: (target?: ModelPickerValue) => void;
}

/** The saved base resume: its PDF preview, and live progress while a new upload converts. */
export function BaseResumeSection({
  baseResume,
  conversion,
  conversionRoute,
  providers,
  isUploading,
  isRetrying,
  error,
  onReplaceBaseResume,
  onRetryConversion,
}: BaseResumeSectionProps) {
  const view = resolveViewState(baseResume, conversion);
  const busy = isUploading || isRetrying || view.kind === "converting";

  const inputRef = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const alert = fileError ?? error;

  const openFilePicker = () => inputRef.current?.click();

  const acceptFiles = (files: FileList | null) => {
    if (busy || !files || files.length === 0) return;
    const { valid, errorMessage } = validateUploadFiles(Array.from(files), {
      acceptedExtensions: [".pdf"],
    });
    setFileError(errorMessage);
    if (valid[0]) onReplaceBaseResume(valid[0]);
  };

  const handleDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    acceptFiles(event.dataTransfer.files);
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setIsDragging(!busy);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsDragging(false);
        }
      }}
      onDrop={handleDrop}
    >
      <SettingsSection
        title="Base resume"
        icon={<FileText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
        className={cn(isDragging && "border-ring bg-accent/35")}
        action={
          <>
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,application/pdf"
              aria-label="Upload base resume PDF"
              className="hidden"
              disabled={busy}
              onChange={(event) => {
                acceptFiles(event.target.files);
                event.target.value = "";
              }}
            />
            <Button variant="ghost" size="sm" disabled={busy} onClick={openFilePicker}>
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              {view.kind === "empty" ? "Upload PDF" : "Replace PDF"}
            </Button>
          </>
        }
      >
        {view.kind === "empty" ? (
          <button
            type="button"
            disabled={busy}
            onClick={openFilePicker}
            className="flex min-h-14 w-full cursor-pointer items-center justify-center rounded-lg border border-dashed border-border px-3 text-[13px] text-muted-foreground transition-colors hover:border-input hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45"
          >
            {isUploading ? "Uploading..." : "Drop a PDF here or click to browse"}
          </button>
        ) : (
          <BaseResumeDisclosure
            view={view}
            isUploading={isUploading}
            isRetrying={isRetrying}
            conversionRoute={conversionRoute}
            providers={providers}
            onRetryConversion={onRetryConversion}
          />
        )}
        {alert ? (
          <p role="alert" className="pt-1 text-xs text-error-foreground">
            {alert}
          </p>
        ) : null}
      </SettingsSection>
    </div>
  );
}

type SavedResumeView = Exclude<BaseResumeViewState, { kind: "empty" }>;

function metaLabel(view: SavedResumeView): string {
  switch (view.kind) {
    case "converting":
      return agentProgressLabel(view.run) ?? "PDF";
    case "failed":
      return "PDF";
    case "ready":
      return view.run?.doneLabel ?? "PDF";
  }
}

function BaseResumeDisclosure({
  view,
  isUploading,
  isRetrying,
  conversionRoute,
  providers,
  onRetryConversion,
}: { view: SavedResumeView; isUploading: boolean } & Pick<
  BaseResumeSectionProps,
  "isRetrying" | "conversionRoute" | "providers" | "onRetryConversion"
>) {
  const panelId = useId();
  const [expanded, setExpanded] = useState(view.kind !== "ready");
  // Kept mounted after the first open so the panel closes smoothly and reopens at once.
  const [previewOpened, setPreviewOpened] = useState(expanded);
  const [lastKind, setLastKind] = useState(view.kind);

  if (expanded && !previewOpened) {
    setPreviewOpened(true);
  }
  // New progress or a new failure opens the panel. Success leaves it as it is, so someone
  // watching the conversion sees the new PDF.
  if (view.kind !== lastKind) {
    setLastKind(view.kind);
    if (view.kind !== "ready") setExpanded(true);
  }

  return (
    <div>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={panelId}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full cursor-pointer items-center gap-3 rounded-lg py-1 pr-2 text-left transition-colors hover:bg-accent/35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AttachmentIcon filename={view.filename} kind="pdf" />
        <AttachmentInfo>
          <AttachmentName title={view.filename}>{view.filename}</AttachmentName>
          <AttachmentMeta>{isUploading ? "Uploading..." : metaLabel(view)}</AttachmentMeta>
        </AttachmentInfo>
        {view.kind === "converting" ? <WorkingStatus run={view.run} /> : null}
        {view.kind === "failed" ? (
          <span className="shrink-0 rounded-full bg-error-surface px-2 py-0.5 text-xs font-medium text-error-foreground">
            Failed
          </span>
        ) : null}
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none",
            expanded && "rotate-180",
          )}
          aria-hidden="true"
        />
      </button>

      <div
        id={panelId}
        inert={!expanded}
        className={cn(
          "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
          expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
        )}
      >
        <div className="-mx-1 min-h-0 overflow-hidden">
          <div className="px-1 pt-3 pb-1">
            {view.kind === "converting" ? <AgentRunSteps run={view.run} /> : null}
            {view.kind === "failed" ? (
              <FailedConversion
                run={view.run}
                isRetrying={isRetrying || isUploading}
                conversionRoute={conversionRoute}
                providers={providers}
                onRetryConversion={onRetryConversion}
              />
            ) : null}
            {view.kind === "ready" && previewOpened ? (
              <>
                {view.run?.warning ? (
                  <p className="pb-3 text-xs text-warning-foreground">{view.run.warning}</p>
                ) : null}
                <ResumePdfPreview
                  pdfUrl={API_ENDPOINTS.onboardingResumePdf}
                  versionKey={`${view.updatedAt}-${view.run?.updatedAt ?? ""}`}
                  altPrefix="Base resume"
                  unavailableMessage="Converted base resume PDF is not available yet. Replace it with a PDF to generate a preview."
                />
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

function WorkingStatus({ run }: { run: OnboardingAgentRun }) {
  const elapsed = formatAgentElapsed(useAgentElapsedMs(run, true));
  return (
    <span className="flex shrink-0 items-center gap-2 text-xs font-medium tabular-nums">
      <ThinkingGridIcon state="working" />
      <span className="thinking-shimmer">Working for {elapsed}</span>
    </span>
  );
}

function FailedConversion({
  run,
  isRetrying,
  conversionRoute,
  providers,
  onRetryConversion,
}: { run: OnboardingAgentRun } & Pick<
  BaseResumeSectionProps,
  "isRetrying" | "conversionRoute" | "providers" | "onRetryConversion"
>) {
  const [picked, setPicked] = useState<ModelPickerValue | null>(null);
  const model = resolveAgentModel(providers, picked ?? conversionRoute);

  return (
    <>
      <AgentRunSteps run={run} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center">
            <AlertCircle className="h-4 w-4 text-error" aria-hidden="true" />
          </span>
          <p className="min-w-0 text-[13px] font-medium leading-5 text-error-foreground">
            {run.error ?? "Resume conversion failed."}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {model ? (
            <ModelPickerPopover
              ariaLabel="Model for resume conversion"
              value={model}
              providers={providers}
              onChange={setPicked}
            />
          ) : null}
          <Button
            variant="outline"
            size="sm"
            disabled={isRetrying}
            onClick={() =>
              onRetryConversion(
                model
                  ? {
                      provider: model.provider,
                      model: model.model,
                      thinkingLevel: model.thinkingLevel,
                    }
                  : undefined,
              )
            }
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            Retry
          </Button>
        </div>
      </div>
    </>
  );
}
