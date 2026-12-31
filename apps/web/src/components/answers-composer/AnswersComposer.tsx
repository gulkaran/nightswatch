import { ThinkingGridIcon } from "@/components/ThinkingGridIcon";
import { PROVIDER_LABELS, ProviderIcon } from "@/components/brand/ProviderIcon";
import {
  ATTACHMENT_EXTENSIONS,
  parseAttachment,
} from "@/components/resume-composer/composer-state";
import {
  ModelPickerPopover,
  type ModelPickerValue,
} from "@/components/settings/ModelPickerPopover";
import {
  Attachment,
  AttachmentIcon,
  AttachmentInfo,
  AttachmentMeta,
  AttachmentName,
  AttachmentRemove,
} from "@/components/ui/attachment";
import { fetchProvidersHealth, fetchSettings, queryKeys } from "@/lib/api";
import { cn } from "@/lib/cn";
import { formatAgentElapsed } from "@/lib/format-elapsed";
import { countOf } from "@/lib/plural";
import {
  type AnswerChatTurn,
  type AnswersChatProgressPhase,
  RESUME_CHAT_INSTRUCTION_MAX_CHARS,
  RESUME_CHAT_MAX_ATTACHMENTS,
  type ResumeChatAttachment,
} from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, ArrowUp, ChevronDown, Paperclip, Sparkles, X } from "lucide-react";
import {
  type ChangeEvent,
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type AnswersChatProgressSnapshot,
  type AnswersComposerState,
  type AnswersComposerTurn,
  type TargetFieldRef,
  canSubmitAnswers,
} from "./composer-state";
import { useAnswersComposer } from "./use-answers-composer";

const MAX_TEXTAREA_HEIGHT_PX = 148;

const PHASE_LABELS: Record<AnswersChatProgressPhase, string> = {
  selecting_evidence: "Gathering evidence",
  editing: "Revising answers",
  saving: "Saving changes",
};

export interface AnswersComposerProps {
  applicationId: string;
  /** `application.updatedAt` of the answers on screen. */
  expectedUpdatedAt: string;
  /** Committed turns, oldest first. */
  turns: AnswerChatTurn[];
  /** Field labels keyed by field key, for displaying targeted field badges. */
  fieldLabelByKey: ReadonlyMap<string, string>;
  /** Externally selected field to focus on (from per-field Edit with AI button). */
  requestedTargetField: TargetFieldRef | null;
  onRequestedTargetHandled: () => void;
  /** Why the composer cannot send right now, or null when it can. */
  disabledReason: string | null;
  onCommitted: (turn: AnswerChatTurn) => void;
  /** Scrolls to and flashes the fields modified by a turn. */
  onHighlightChanges: (fieldKeys: readonly string[]) => void;
}

export function AnswersComposer(props: AnswersComposerProps) {
  const { state, dispatch, submit } = useAnswersComposer(
    props.applicationId,
    props.expectedUpdatedAt,
    props.fieldLabelByKey,
    props.onCommitted,
  );
  const [pickedModel, setPickedModel] = useState<ModelPickerValue | null>(null);
  const [attachError, setAttachError] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const settingsQuery = useQuery({
    queryKey: queryKeys.settings,
    queryFn: () => fetchSettings(),
    staleTime: 30_000,
  });
  const providersQuery = useQuery({
    queryKey: queryKeys.providers,
    queryFn: () => fetchProvidersHealth(),
    staleTime: 60_000,
  });
  const route = settingsQuery.data?.modelRoutes.find((entry) => entry.stage === "draft_answers");
  const model: ModelPickerValue | null =
    pickedModel ??
    (route
      ? { provider: route.provider, model: route.model, thinkingLevel: route.thinkingLevel }
      : null);

  useEffect(() => {
    if (!props.requestedTargetField) {
      return;
    }
    dispatch({ type: "target_field_set", targetField: props.requestedTargetField });
    props.onRequestedTargetHandled();
    textareaRef.current?.focus();
  }, [props.requestedTargetField, props.onRequestedTargetHandled, dispatch]);

  const expanded = state.panel === "expanded";
  useEffect(() => {
    if (!expanded) {
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        dispatch({ type: "collapse" });
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [expanded, dispatch]);

  const send = () => {
    setAttachError(null);
    submit(model);
  };

  const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    let attached = state.attachments.length;
    let error: string | null = null;
    for (const file of files) {
      const result = parseAttachment(file.name, await file.text(), attached);
      if (result.ok) {
        dispatch({ type: "attachment_added", attachment: result.attachment });
        attached += 1;
      } else {
        error = result.error;
      }
    }
    setAttachError(error);
  };

  return (
    <div
      ref={rootRef}
      className="relative mx-auto w-full max-w-[640px]"
      onKeyDown={(event) => {
        if (event.key === "Escape" && expanded) {
          event.preventDefault();
          dispatch({ type: "collapse" });
        }
      }}
    >
      {expanded && (state.turn.kind !== "idle" || props.turns.length > 0) ? (
        <AnswersComposerPanel
          turn={state.turn}
          turns={props.turns}
          fieldLabelByKey={props.fieldLabelByKey}
          onHighlightChanges={(keys) => {
            dispatch({ type: "collapse" });
            props.onHighlightChanges(keys);
          }}
        />
      ) : null}
      <AnswersComposerPill
        textareaRef={textareaRef}
        state={state}
        disabledReason={props.disabledReason}
        attachError={attachError}
        model={model}
        providers={providersQuery.data?.providers ?? []}
        onModelChange={setPickedModel}
        onDraftChange={(draft) => dispatch({ type: "draft_changed", draft })}
        onFocus={() => dispatch({ type: "expand" })}
        onAttach={() => fileInputRef.current?.click()}
        onRemoveAttachment={(index) => dispatch({ type: "attachment_removed", index })}
        onClearTargetField={() => dispatch({ type: "target_field_set", targetField: null })}
        onSend={send}
      />
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={ATTACHMENT_EXTENSIONS.join(",")}
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(event) => void handleFiles(event)}
      />
    </div>
  );
}

function AnswersComposerPill({
  textareaRef,
  state,
  disabledReason,
  attachError,
  model,
  providers,
  onModelChange,
  onDraftChange,
  onFocus,
  onAttach,
  onRemoveAttachment,
  onClearTargetField,
  onSend,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  state: AnswersComposerState;
  disabledReason: string | null;
  attachError: string | null;
  model: ModelPickerValue | null;
  providers: Parameters<typeof ModelPickerPopover>[0]["providers"];
  onModelChange: (next: ModelPickerValue) => void;
  onDraftChange: (draft: string) => void;
  onFocus: () => void;
  onAttach: () => void;
  onRemoveAttachment: (index: number) => void;
  onClearTargetField: () => void;
  onSend: () => void;
}) {
  const [multiline, setMultiline] = useState(false);
  const disabled = disabledReason !== null;
  const running = state.turn.kind === "running";

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure whenever the text changes
  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) {
      return;
    }
    textarea.style.height = "auto";
    const height = Math.min(textarea.scrollHeight, MAX_TEXTAREA_HEIGHT_PX);
    textarea.style.height = `${height}px`;
    if (state.draft.length === 0) {
      setMultiline(false);
    } else if (wrapsPastOneLine(textarea)) {
      setMultiline(true);
    }
  }, [state.draft, multiline]);

  const stacked = multiline || state.attachments.length > 0 || state.targetField !== null;

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      onSend();
    }
  };

  const placeholder =
    disabledReason ??
    (state.targetField ? `Ask to edit "${state.targetField.label}"…` : "Ask to edit answers…");

  return (
    <div
      className={cn(
        "context-glass flex flex-wrap items-end gap-1 rounded-[22px] p-1.5 transition-[border-radius] duration-150",
        stacked && "rounded-2xl",
        disabled && "opacity-80",
      )}
    >
      {state.targetField !== null || state.attachments.length > 0 ? (
        <div className="order-first flex basis-full flex-wrap items-center gap-1.5 p-1">
          {state.targetField ? (
            <span
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-secondary/75 py-0.5 pr-1.5 pl-2.5 text-xs text-foreground"
              title={`Editing only: ${state.targetField.label}`}
            >
              <Sparkles className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="max-w-[320px] truncate">{state.targetField.label}</span>
              <button
                type="button"
                aria-label={`Stop targeting ${state.targetField.label}`}
                disabled={running}
                onClick={onClearTargetField}
                className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ) : null}
          {state.attachments.length > 0 ? (
            <ul aria-label="Attached files" className="flex flex-wrap gap-1.5">
              {state.attachments.map((attachment, index) => (
                <li key={`${attachment.name}-${index}`}>
                  <AttachmentChip
                    attachment={attachment}
                    onRemove={() => onRemoveAttachment(index)}
                  />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        aria-label="Attach text files"
        title="Attach .txt, .md, .tex, or .json files"
        disabled={disabled || running || state.attachments.length >= RESUME_CHAT_MAX_ATTACHMENTS}
        onClick={onAttach}
        className="order-1 flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45"
      >
        <Paperclip className="h-4 w-4" aria-hidden="true" />
      </button>
      <textarea
        ref={textareaRef}
        rows={1}
        maxLength={RESUME_CHAT_INSTRUCTION_MAX_CHARS}
        value={state.draft}
        disabled={disabled}
        aria-label="Ask for an answer edit"
        placeholder={placeholder}
        onChange={(event) => onDraftChange(event.target.value)}
        onFocus={onFocus}
        onKeyDown={handleKeyDown}
        className={cn(
          "min-h-8 resize-none bg-transparent py-1 text-sm leading-6 text-foreground placeholder:text-placeholder focus:outline-none disabled:cursor-not-allowed",
          stacked ? "order-0 basis-full px-2.5 pt-1.5" : "order-2 min-w-0 flex-1 px-1",
        )}
      />
      <div className="order-3 ml-auto flex shrink-0 items-center gap-1">
        {model ? (
          <ModelPickerPopover
            ariaLabel="Model for this answer edit"
            value={model}
            providers={providers}
            disabled={disabled}
            placement="above"
            onChange={onModelChange}
          />
        ) : null}
        <button
          type="button"
          aria-label="Send answer edit"
          disabled={disabled || !canSubmitAnswers(state)}
          onClick={onSend}
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-[opacity,transform] hover:opacity-90 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-35"
        >
          <ArrowUp className="h-4 w-4" strokeWidth={2.5} aria-hidden="true" />
        </button>
      </div>
      {attachError ? (
        <p
          role="alert"
          className="order-last basis-full truncate px-2.5 pb-1 text-xs text-error-foreground"
        >
          {attachError}
        </p>
      ) : null}
    </div>
  );
}

function wrapsPastOneLine(textarea: HTMLTextAreaElement): boolean {
  const style = window.getComputedStyle(textarea);
  const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
  const lineHeight = Number.parseFloat(style.lineHeight);
  return textarea.scrollHeight - padding > lineHeight * 1.5;
}

function AttachmentChip({
  attachment,
  onRemove,
}: {
  attachment: ResumeChatAttachment;
  onRemove: () => void;
}) {
  return (
    <Attachment className="max-w-[220px] py-1.5 pl-1.5">
      <AttachmentIcon filename={attachment.name} className="h-8 w-8 rounded-lg" />
      <AttachmentInfo>
        <AttachmentName className="text-xs">{attachment.name}</AttachmentName>
        <AttachmentMeta className="text-2xs">
          {countOf(attachment.text.length, "character")}
        </AttachmentMeta>
      </AttachmentInfo>
      <AttachmentRemove aria-label={`Remove ${attachment.name}`} onClick={onRemove} />
    </Attachment>
  );
}

function AnswersThinkingState({
  startedAt,
  progress,
}: {
  startedAt: number;
  progress: AnswersChatProgressSnapshot | null;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, []);

  const label = progress ? PHASE_LABELS[progress.phase] : "Working";

  return (
    <div aria-live="polite" className="flex items-center gap-2 text-[13px] tabular-nums">
      <ThinkingGridIcon state="working" />
      <span className="thinking-shimmer font-medium">
        {label} for {formatAgentElapsed(nowMs - startedAt)}
      </span>
      {progress ? (
        <span
          className="ml-auto flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground"
          title={progress.model ?? PROVIDER_LABELS[progress.provider]}
        >
          <ProviderIcon provider={progress.provider} className="h-3.5 w-3.5" />
        </span>
      ) : null}
    </div>
  );
}

function AnswersComposerPanel({
  turn,
  turns,
  fieldLabelByKey,
  onHighlightChanges,
}: {
  turn: AnswersComposerTurn;
  turns: AnswerChatTurn[];
  fieldLabelByKey: ReadonlyMap<string, string>;
  onHighlightChanges: (fieldKeys: readonly string[]) => void;
}) {
  const latest = turn.kind === "idle" ? turns.at(-1) : undefined;
  const earlier = latest ? turns.slice(0, -1) : turns;

  return (
    <section
      aria-label="Answer edits"
      className="context-glass absolute right-0 bottom-full left-0 mb-2 max-h-[min(60vh,520px)] overflow-y-auto rounded-2xl p-3"
    >
      {earlier.length > 0 ? <EarlierAnswerEdits turns={earlier} /> : null}
      {turn.kind === "running" ? (
        <div className="space-y-2.5">
          <InstructionBubble
            instruction={turn.instruction}
            targetLabel={turn.targetField?.label ?? null}
            attachments={turn.attachments}
          />
          <AnswersThinkingState startedAt={turn.startedAt} progress={turn.progress} />
        </div>
      ) : turn.kind === "failed" ? (
        <div className="space-y-2.5">
          <InstructionBubble instruction={turn.instruction} targetLabel={null} attachments={[]} />
          <p
            role="alert"
            title={turn.error}
            className="flex items-center gap-2 text-[13px] text-error-foreground"
          >
            <AlertCircle className="h-4 w-4 shrink-0 text-error" aria-hidden="true" />
            <span className="truncate">{turn.error}</span>
          </p>
        </div>
      ) : latest ? (
        <div className="space-y-2.5">
          <InstructionBubble
            instruction={latest.instruction}
            targetLabel={
              latest.targetFieldKey
                ? (fieldLabelByKey.get(latest.targetFieldKey) ?? latest.targetFieldKey)
                : null
            }
            attachments={latest.attachments}
          />
          <AnswerTurnReply
            turn={latest}
            onShowChanges={() =>
              onHighlightChanges(latest.changes.map((change) => change.fieldKey))
            }
          />
        </div>
      ) : null}
    </section>
  );
}

function InstructionBubble({
  instruction,
  targetLabel,
  attachments,
}: {
  instruction: string;
  targetLabel: string | null;
  attachments: ResumeChatAttachment[];
}) {
  return (
    <div className="flex flex-col items-end gap-1">
      {targetLabel ? (
        <p className="max-w-[85%] truncate text-2xs text-muted-foreground">{targetLabel}</p>
      ) : null}
      <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-secondary px-3 py-1.5 text-[13px] leading-5 text-foreground">
        {instruction}
      </p>
      {attachments.length > 0 ? (
        <p className="max-w-[85%] truncate text-2xs text-muted-foreground">
          {attachments.map((attachment) => attachment.name).join(", ")}
        </p>
      ) : null}
    </div>
  );
}

const changeChip =
  "inline-flex items-center rounded-full border border-border bg-secondary/60 px-2 py-0.5 text-2xs font-medium text-muted-foreground";

function AnswerTurnReply({
  turn,
  onShowChanges,
}: {
  turn: AnswerChatTurn;
  onShowChanges: () => void;
}) {
  return (
    <div className="flex items-start gap-2">
      <ThinkingGridIcon state="done" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-[13px] leading-5 text-foreground">{turn.reply || "Done."}</p>
        {turn.changes.length === 0 ? (
          <span className={changeChip}>No changes</span>
        ) : (
          <button
            type="button"
            title="Highlight updated answers"
            onClick={onShowChanges}
            className={cn(
              changeChip,
              "cursor-pointer transition-colors hover:border-ring/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            )}
          >
            {countOf(turn.changes.length, "change")}
          </button>
        )}
      </div>
    </div>
  );
}

function EarlierAnswerEdits({ turns }: { turns: AnswerChatTurn[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-3 border-b border-border/70 pb-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full cursor-pointer items-center justify-between rounded-md px-1 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {countOf(turns.length, "earlier edit")}
        <ChevronDown
          className={cn("h-3.5 w-3.5 transition-transform duration-200", open && "rotate-180")}
          aria-hidden="true"
        />
      </button>
      {open ? (
        <ol className="mt-1.5 max-h-40 space-y-1.5 overflow-y-auto pr-1">
          {turns.map((turn) => (
            <li key={turn.id} className="rounded-lg px-1 py-1 text-xs">
              <p className="truncate font-medium text-foreground" title={turn.instruction}>
                {turn.instruction}
              </p>
              <p className="truncate text-muted-foreground" title={turn.reply}>
                {turn.reply || "Done."} ·{" "}
                {turn.changes.length === 0 ? "no changes" : countOf(turn.changes.length, "change")}
              </p>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
