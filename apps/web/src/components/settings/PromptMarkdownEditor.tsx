import { cn } from "@/lib/cn";
import {
  cycleHeadingOnSelection,
  getSelectionOffsets,
  markdownToHtml,
  restoreSelectionOffsets,
  serializeElementToMarkdown,
  toggleInlineCodeOnSelection,
  tryApplyMarkdownInputRule,
} from "@/lib/markdown-dom";
import {
  type EditorHistory,
  type EditorSnapshot,
  canRedo,
  canUndo,
  createHistory,
  pushDiscreteChange,
  pushTypingChange,
  redoHistory,
  undoHistory,
} from "@/lib/markdown-editor";
import { Bold, Code, Heading2, Italic, List, ListOrdered, Redo2, Undo2 } from "lucide-react";
import {
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";

interface ToolbarButtonProps {
  label: string;
  shortcut?: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function ToolbarButton({ label, shortcut, disabled, onClick, children }: ToolbarButtonProps) {
  const title = shortcut ? `${label} (${shortcut})` : label;
  return (
    <button
      type="button"
      title={title}
      aria-label={label}
      disabled={disabled}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors",
        "hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
        "disabled:pointer-events-none disabled:opacity-35",
      )}
    >
      {children}
    </button>
  );
}

export interface PromptMarkdownEditorProps {
  /** Changing this key resets the undo/redo history (e.g. switching stage tabs). */
  resetKey: string;
  value: string;
  ariaLabel: string;
  toolbarRight?: ReactNode;
  onChange: (nextValue: string) => void;
  onBlur?: () => void;
}

export function PromptMarkdownEditor({
  resetKey,
  value,
  ariaLabel,
  toolbarRight,
  onChange,
  onBlur,
}: PromptMarkdownEditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [history, setHistory] = useState<EditorHistory>(() => createHistory(value));
  const lastResetKeyRef = useRef<string | null>(null);
  const lastEmittedRef = useRef<string>(value);
  const isComposingRef = useRef(false);

  // Sync DOM from Markdown on mount, stage change, or external updates (e.g. Reset to default).
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;

    if (lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      lastEmittedRef.current = value;
      el.innerHTML = markdownToHtml(value);
      setHistory(createHistory(value));
      return;
    }

    // External update (e.g. Reset to default) — push as an undoable step and re-render DOM.
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value;
      el.innerHTML = markdownToHtml(value);
      setHistory((prev) =>
        pushDiscreteChange(prev, {
          value,
          selectionStart: value.length,
          selectionEnd: value.length,
        }),
      );
    }
  }, [resetKey, value]);

  const readSnapshot = useCallback((): EditorSnapshot | null => {
    const el = editorRef.current;
    if (!el) return null;
    const markdown = serializeElementToMarkdown(el);
    const offsets = getSelectionOffsets(el);
    return {
      value: markdown,
      selectionStart: offsets?.start ?? markdown.length,
      selectionEnd: offsets?.end ?? markdown.length,
    };
  }, []);

  const commitDomChange = useCallback(
    (discrete: boolean) => {
      const snapshot = readSnapshot();
      if (!snapshot) return;

      setHistory((prev) =>
        discrete ? pushDiscreteChange(prev, snapshot) : pushTypingChange(prev, snapshot),
      );
      if (snapshot.value !== lastEmittedRef.current) {
        lastEmittedRef.current = snapshot.value;
        onChange(snapshot.value);
      }
    },
    [onChange, readSnapshot],
  );

  const applyRichCommand = useCallback(
    (
      command: "bold" | "italic" | "strikeThrough" | "insertUnorderedList" | "insertOrderedList",
    ) => {
      const el = editorRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      document.execCommand(command);
      commitDomChange(true);
    },
    [commitDomChange],
  );

  const applyInlineCode = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (toggleInlineCodeOnSelection(el)) {
      commitDomChange(true);
    }
  }, [commitDomChange]);

  const applyCycleHeading = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    if (cycleHeadingOnSelection(el)) {
      commitDomChange(true);
    }
  }, [commitDomChange]);

  const handleUndo = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    setHistory((prev) => {
      if (!canUndo(prev)) return prev;
      const next = undoHistory(prev);
      el.innerHTML = markdownToHtml(next.present.value);
      el.focus({ preventScroll: true });
      restoreSelectionOffsets(el, next.present.selectionStart, next.present.selectionEnd);
      if (next.present.value !== lastEmittedRef.current) {
        lastEmittedRef.current = next.present.value;
        onChange(next.present.value);
      }
      return next;
    });
  }, [onChange]);

  const handleRedo = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    setHistory((prev) => {
      if (!canRedo(prev)) return prev;
      const next = redoHistory(prev);
      el.innerHTML = markdownToHtml(next.present.value);
      el.focus({ preventScroll: true });
      restoreSelectionOffsets(el, next.present.selectionStart, next.present.selectionEnd);
      if (next.present.value !== lastEmittedRef.current) {
        lastEmittedRef.current = next.present.value;
        onChange(next.present.value);
      }
      return next;
    });
  }, [onChange]);

  const handleInput = () => {
    if (isComposingRef.current) return;
    const el = editorRef.current;
    if (!el) return;

    const ruleApplied = tryApplyMarkdownInputRule(el);
    commitDomChange(ruleApplied);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const mod = event.metaKey || event.ctrlKey;
    const key = event.key.toLowerCase();

    if (mod && !event.altKey) {
      if (key === "z") {
        event.preventDefault();
        if (event.shiftKey) {
          handleRedo();
        } else {
          handleUndo();
        }
        return;
      }
      if (key === "y" && !event.shiftKey) {
        event.preventDefault();
        handleRedo();
        return;
      }
      if (key === "b" && !event.shiftKey) {
        event.preventDefault();
        applyRichCommand("bold");
        return;
      }
      if (key === "i" && !event.shiftKey) {
        event.preventDefault();
        applyRichCommand("italic");
        return;
      }
      if (key === "e" && !event.shiftKey) {
        event.preventDefault();
        applyInlineCode();
        return;
      }
      if (key === "x" && event.shiftKey) {
        event.preventDefault();
        applyRichCommand("strikeThrough");
        return;
      }
      if (key === "8" && event.shiftKey) {
        event.preventDefault();
        applyRichCommand("insertUnorderedList");
        return;
      }
      if (key === "7" && event.shiftKey) {
        event.preventDefault();
        applyRichCommand("insertOrderedList");
        return;
      }
      if (key === "h" && event.shiftKey) {
        event.preventDefault();
        applyCycleHeading();
        return;
      }
    }

    if (event.key === "Tab") {
      event.preventDefault();
      document.execCommand(event.shiftKey ? "outdent" : "indent");
      commitDomChange(true);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    event.preventDefault();
    const plain = event.clipboardData.getData("text/plain");
    if (!plain) return;
    document.execCommand("insertText", false, plain);
    commitDomChange(true);
  };

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/25 px-3 py-1.5">
        <div className="flex items-center gap-0.5">
          <ToolbarButton
            label="Undo"
            shortcut="⌘Z"
            disabled={!canUndo(history)}
            onClick={handleUndo}
          >
            <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Redo"
            shortcut="⇧⌘Z"
            disabled={!canRedo(history)}
            onClick={handleRedo}
          >
            <Redo2 className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>

          <span className="mx-1 h-3.5 w-px bg-border" aria-hidden="true" />

          <ToolbarButton label="Bold" shortcut="⌘B" onClick={() => applyRichCommand("bold")}>
            <Bold className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton label="Italic" shortcut="⌘I" onClick={() => applyRichCommand("italic")}>
            <Italic className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton label="Inline code" shortcut="⌘E" onClick={applyInlineCode}>
            <Code className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton label="Heading" shortcut="⇧⌘H" onClick={applyCycleHeading}>
            <Heading2 className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Bullet list"
            shortcut="⇧⌘8"
            onClick={() => applyRichCommand("insertUnorderedList")}
          >
            <List className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
          <ToolbarButton
            label="Numbered list"
            shortcut="⇧⌘7"
            onClick={() => applyRichCommand("insertOrderedList")}
          >
            <ListOrdered className="h-3.5 w-3.5" aria-hidden="true" />
          </ToolbarButton>
        </div>

        {toolbarRight ? <div className="flex items-center gap-2">{toolbarRight}</div> : null}
      </div>

      <div
        ref={editorRef}
        role="textbox"
        tabIndex={0}
        aria-multiline="true"
        aria-label={ariaLabel}
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onBlur={onBlur}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false;
          handleInput();
        }}
        className="prompt-markdown-surface"
      />
    </div>
  );
}
