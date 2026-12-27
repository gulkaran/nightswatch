import {
  type ExtensionPrepCaptureRequest,
  type ExtensionPrepCaptureResponse,
  type ExtensionPrepLookupResponse,
  type ExtensionPrepSource,
  type PrepDifficulty,
  dedupePrepTags,
} from "@nightswatch/shared";
import { h } from "./dom.js";
import type { PendingPrepCapture } from "./messages.js";

export const PREP_AUTO_CLOSE_MS = 1_600;

const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_SUGGESTIONS = 3;
const MAX_PATTERNS = 30;
const MAX_COMPANIES = 40;
const MAX_TAG_LENGTH = 80;

/** What the person edits. The view writes straight to it, so a re-render keeps every keystroke. */
export interface PrepFormDraft {
  title: string;
  notes: string;
  patterns: string[];
  companies: string[];
  timeComplexity: string;
  spaceComplexity: string;
  /** Text typed into a tag input but not yet added as a tag. */
  patternInput: string;
  companyInput: string;
}

export interface PrepCaptureState {
  pending: PendingPrepCapture;
  /** Null until the engine answers, and when the lookup failed. */
  lookup: ExtensionPrepLookupResponse | null;
  lookupError?: string;
  saving: boolean;
  saveError?: string;
  draft: PrepFormDraft;
}

export interface PrepCaptureHandlers {
  onSave: () => void;
  onSkip: () => void;
  onOpenExisting: (pageId: string) => void;
}

export interface PrepSavedState {
  result: ExtensionPrepCaptureResponse;
  source: ExtensionPrepSource;
}

export interface PrepSavedHandlers {
  onOpen: () => void;
  onDone: () => void;
  autoClose: AutoClose;
}

// ---------------------------------------------------------------------------------------------
// Draft
// ---------------------------------------------------------------------------------------------

export function createPrepFormDraft(pending: PendingPrepCapture): PrepFormDraft {
  return {
    title: pending.draft.title,
    notes: "",
    patterns: [],
    companies: [],
    timeComplexity: "",
    spaceComplexity: "",
    patternInput: "",
    companyInput: "",
  };
}

/** Pre-fills the draft from the engine, keeping whatever the person entered while it loaded. */
export function applyPrepLookup(draft: PrepFormDraft, lookup: ExtensionPrepLookupResponse): void {
  draft.title = lookup.existingTitle ?? lookup.suggestedTitle;
  draft.patterns = dedupePrepTags([
    ...lookup.existingPatterns,
    ...lookup.suggestedPatterns,
    ...draft.patterns,
  ]).slice(0, MAX_PATTERNS);
  draft.companies = dedupePrepTags([
    ...lookup.existingCompanies,
    ...lookup.suggestedCompanies,
    ...draft.companies,
  ]).slice(0, MAX_COMPANIES);
  draft.timeComplexity ||= lookup.existingTimeComplexity ?? "";
  draft.spaceComplexity ||= lookup.existingSpaceComplexity ?? "";
}

function addTags(tags: string[], raw: string, max: number): string[] {
  const added = raw.split(",").map((tag) => tag.trim().slice(0, MAX_TAG_LENGTH));
  return dedupePrepTags([...tags, ...added]).slice(0, max);
}

function problemOf({ pending, lookup }: Pick<PrepCaptureState, "pending" | "lookup">) {
  return {
    leetcodeNumber: pending.draft.leetcodeNumber ?? lookup?.leetcodeNumber ?? null,
    difficulty: pending.draft.difficulty ?? lookup?.suggestedDifficulty ?? null,
  };
}

export function prepCaptureRequest(
  state: Pick<PrepCaptureState, "pending" | "lookup" | "draft">,
): ExtensionPrepCaptureRequest {
  const { draft } = state;
  const captured = state.pending.draft;
  return {
    source: captured.source,
    slug: captured.slug,
    url: captured.url,
    title: draft.title,
    ...problemOf(state),
    problemHtml: captured.problemHtml,
    solutionCode: captured.solutionCode,
    language: captured.language,
    runtime: captured.runtime,
    memory: captured.memory,
    notesMarkdown: draft.notes,
    patterns: addTags(draft.patterns, draft.patternInput, MAX_PATTERNS),
    companies: addTags(draft.companies, draft.companyInput, MAX_COMPANIES),
    timeComplexity: draft.timeComplexity.trim() || null,
    spaceComplexity: draft.spaceComplexity.trim() || null,
  };
}

// ---------------------------------------------------------------------------------------------
// Capture view
// ---------------------------------------------------------------------------------------------

const DIFFICULTY_LABELS: Record<PrepDifficulty, string> = {
  easy: "Easy",
  medium: "Medium",
  hard: "Hard",
};

const LANGUAGE_LABELS: Record<string, string> = {
  cpp: "C++",
  csharp: "C#",
  javascript: "JavaScript",
  typescript: "TypeScript",
  php: "PHP",
  sql: "SQL",
};

function languageLabel(language: string): string {
  return LANGUAGE_LABELS[language] ?? language.charAt(0).toUpperCase() + language.slice(1);
}

function problemCard(state: PrepCaptureState, handlers: PrepCaptureHandlers): HTMLElement {
  const { pending, lookup, draft } = state;
  const { leetcodeNumber, difficulty } = problemOf(state);
  const accepted = pending.trigger === "accepted";
  const metrics = [pending.draft.runtime, pending.draft.memory].filter(Boolean).join(" · ");
  const existingPageId = lookup?.existingPageId;
  return h(
    "section",
    { class: "card prep-problem", "aria-label": "Problem" },
    h(
      "h1",
      { class: "prep-problem__title" },
      leetcodeNumber !== null && h("span", { class: "prep-problem__number" }, `#${leetcodeNumber}`),
      leetcodeNumber !== null && " ",
      draft.title,
    ),
    h(
      "div",
      { class: "prep-problem__meta" },
      difficulty &&
        h(
          "span",
          { class: `prep-badge prep-badge--${difficulty}`, "data-prep": "difficulty" },
          DIFFICULTY_LABELS[difficulty],
        ),
      h(
        "span",
        { class: accepted ? "prep-badge prep-badge--passed" : "prep-badge", "data-prep": "status" },
        accepted ? "Passed" : "Captured",
      ),
      accepted && metrics && h("span", { class: "prep-problem__metrics" }, metrics),
    ),
    existingPageId &&
      h(
        "p",
        { class: "prep-problem__existing" },
        "Updating existing page",
        h(
          "button",
          {
            type: "button",
            class: "prep-link",
            "aria-label": "Open existing page in Nightswatch",
            onclick: () => handlers.onOpenExisting(existingPageId),
          },
          "Open",
        ),
      ),
  );
}

interface TagEditor {
  label: string;
  field: "pattern" | "company";
  tags: "patterns" | "companies";
  input: "patternInput" | "companyInput";
  max: number;
  known: string[];
}

function tagEditor(draft: PrepFormDraft, editor: TagEditor, readonly: boolean): HTMLElement {
  const inputId = `prep-${editor.field}`;
  const pills = h("ul", { class: "prep-tags__list" });
  const suggestions = h("div", {
    class: "prep-suggestions",
    role: "group",
    "aria-label": `Suggested ${editor.tags}`,
  });
  const input = h("input", {
    id: inputId,
    class: "prep-tags__input",
    type: "text",
    autocomplete: "off",
    placeholder: `Add ${editor.field}…`,
    readonly,
    "data-prep-field": editor.field,
  });
  input.value = draft[editor.input];

  const setInput = (value: string) => {
    input.value = value;
    draft[editor.input] = value;
  };
  const setTags = (tags: string[]) => {
    draft[editor.tags] = tags;
    paint();
  };
  const add = (raw: string) => {
    setInput("");
    setTags(addTags(draft[editor.tags], raw, editor.max));
  };

  function paint(): void {
    const tags = draft[editor.tags];
    pills.hidden = tags.length === 0;
    pills.replaceChildren(
      ...tags.map((tag) =>
        h(
          "li",
          { class: "prep-tag" },
          h("span", { class: "prep-tag__text" }, tag),
          h(
            "button",
            {
              type: "button",
              class: "prep-tag__remove",
              "aria-label": `Remove ${tag}`,
              disabled: readonly,
              onclick: () => {
                setTags(draft[editor.tags].filter((other) => other !== tag));
                input.focus();
              },
            },
            "×",
          ),
        ),
      ),
    );
    const taken = new Set(tags.map((tag) => tag.toLowerCase()));
    const query = draft[editor.input].trim().toLowerCase();
    const matches =
      tags.length >= editor.max
        ? []
        : editor.known
            .filter((tag) => !taken.has(tag.toLowerCase()) && tag.toLowerCase().includes(query))
            .slice(0, MAX_SUGGESTIONS);
    suggestions.hidden = matches.length === 0;
    suggestions.replaceChildren(
      ...matches.map((tag) =>
        h(
          "button",
          {
            type: "button",
            class: "prep-suggestion",
            title: tag,
            "aria-label": `Add ${tag}`,
            disabled: readonly,
            onclick: () => {
              add(tag);
              input.focus();
            },
          },
          tag,
        ),
      ),
    );
  }

  input.addEventListener("keydown", (event) => {
    if (event.isComposing || event.metaKey || event.ctrlKey || readonly) return;
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      if (input.value.trim()) add(input.value);
    } else if (event.key === "Backspace" && input.value === "" && draft[editor.tags].length > 0) {
      event.preventDefault();
      setTags(draft[editor.tags].slice(0, -1));
    }
  });
  input.addEventListener("input", () => {
    // A pasted list carries its own commas.
    if (input.value.includes(",")) {
      add(input.value);
    } else {
      draft[editor.input] = input.value;
      paint();
    }
  });
  paint();

  return h(
    "div",
    { class: "prep-field", "data-prep": editor.tags },
    h("label", { class: "field__label", for: inputId }, editor.label),
    h("div", { class: "prep-tags" }, pills, input),
    suggestions,
  );
}

function complexityField(
  draft: PrepFormDraft,
  key: "timeComplexity" | "spaceComplexity",
  label: string,
  placeholder: string,
  readonly: boolean,
): HTMLElement {
  const input = h("input", {
    type: "text",
    autocomplete: "off",
    spellcheck: "false",
    maxlength: 64,
    placeholder,
    readonly,
    "data-prep-field": key,
    oninput: () => {
      draft[key] = input.value;
    },
  });
  input.value = draft[key];
  return h("label", { class: "field" }, h("span", { class: "field__label" }, label), input);
}

function codePreview({ draft, trigger }: PendingPrepCapture): HTMLElement {
  if (!draft.solutionCode) {
    return h("p", { class: "prep-code prep-code--empty" }, "No code detected");
  }
  return h(
    "details",
    { class: "prep-code" },
    h(
      "summary",
      {},
      trigger === "accepted" ? "Passing solution" : "Current solution",
      draft.language && ` · ${languageLabel(draft.language)}`,
    ),
    h("pre", { tabindex: 0, "aria-label": "Captured code" }, h("code", {}, draft.solutionCode)),
  );
}

export function renderPrepCaptureView(
  state: PrepCaptureState,
  handlers: PrepCaptureHandlers,
): HTMLFormElement {
  const { draft, lookup, saving } = state;
  const save = () => {
    if (!saving) handlers.onSave();
  };
  const notes = h("textarea", {
    id: "prep-notes",
    class: "prep-notes",
    rows: 5,
    maxlength: 100_000,
    placeholder: "What clicked? Key pattern, invariant, or edge cases to remember...",
    readonly: saving,
    "data-prep-field": "notes",
    oninput: () => {
      draft.notes = notes.value;
    },
  });
  notes.value = draft.notes;

  const form = h(
    "form",
    { class: "prep-capture", "aria-label": "Interview prep notes", "aria-busy": saving && "true" },
    problemCard(state, handlers),
    h(
      "div",
      { class: "prep-field" },
      h("label", { class: "field__label", for: "prep-notes" }, "Notes & intuition"),
      notes,
    ),
    tagEditor(
      draft,
      {
        label: "Patterns",
        field: "pattern",
        tags: "patterns",
        input: "patternInput",
        max: MAX_PATTERNS,
        known: lookup?.knownPatterns ?? [],
      },
      saving,
    ),
    tagEditor(
      draft,
      {
        label: "Companies",
        field: "company",
        tags: "companies",
        input: "companyInput",
        max: MAX_COMPANIES,
        known: lookup?.knownCompanies ?? [],
      },
      saving,
    ),
    h(
      "div",
      { class: "prep-complexity", role: "group", "aria-label": "Complexity" },
      complexityField(draft, "timeComplexity", "Time", "O(n)", saving),
      complexityField(draft, "spaceComplexity", "Space", "O(1)", saving),
    ),
    codePreview(state.pending),
    state.lookupError &&
      h(
        "p",
        { class: "field__hint", role: "status", title: state.lookupError },
        "Suggestions didn't load. You can still save your notes.",
      ),
    h(
      "footer",
      { class: "prep-footer" },
      state.saveError && h("p", { class: "notice notice--error", role: "alert" }, state.saveError),
      h(
        "div",
        { class: "prep-footer__actions" },
        h(
          "button",
          {
            type: "button",
            class: "button prep-ghost",
            disabled: saving,
            onclick: () => handlers.onSkip(),
          },
          "Skip",
        ),
        h(
          "button",
          { type: "submit", class: "button button--primary", disabled: saving },
          saving && h("span", { class: "spinner", "aria-hidden": "true" }),
          saving ? "Saving…" : lookup?.existingPageId ? "Update page" : "Save to Nightswatch",
        ),
      ),
    ),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    save();
  });
  form.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !event.isComposing) {
      event.preventDefault();
      if (!event.repeat) save();
    }
  });
  return form;
}

type PrepInput = HTMLInputElement | HTMLTextAreaElement;

function prepInput(container: ParentNode, field: string | undefined): PrepInput | null {
  return field ? container.querySelector<PrepInput>(`[data-prep-field="${field}"]`) : null;
}

export function focusPrepNotes(container: ParentNode): void {
  prepInput(container, "notes")?.focus();
}

/**
 * Notes the caret, scroll, and open code preview of the rendered capture form. The function it
 * returns puts them back once the form has been rendered again.
 */
export function keepPrepPlace(container: HTMLElement): () => void {
  const active = document.activeElement;
  const field = container.contains(active) ? (active as HTMLElement).dataset.prepField : undefined;
  const before = prepInput(container, field);
  const selection = before && ([before.selectionStart, before.selectionEnd] as const);
  const scrollTop = container.scrollTop;
  const notesScroll = prepInput(container, "notes")?.scrollTop ?? 0;
  const codeOpen = container.querySelector<HTMLDetailsElement>("details.prep-code")?.open ?? false;
  return () => {
    const code = container.querySelector<HTMLDetailsElement>("details.prep-code");
    if (code) code.open = codeOpen;
    const after = prepInput(container, field);
    after?.focus({ preventScroll: true });
    if (selection) after?.setSelectionRange(...selection);
    const notes = prepInput(container, "notes");
    if (notes) notes.scrollTop = notesScroll;
    container.scrollTop = scrollTop;
  };
}

// ---------------------------------------------------------------------------------------------
// Saved view
// ---------------------------------------------------------------------------------------------

export interface AutoClose {
  readonly paused: boolean;
  /** Milliseconds left before it closes. */
  remaining(): number;
  pause(): void;
  resume(): void;
  cancel(): void;
}

/** Calls `onClose` once after `ms`, not counting time spent paused. */
export function createAutoClose(onClose: () => void, ms = PREP_AUTO_CLOSE_MS): AutoClose {
  let left = ms;
  let startedAt = 0;
  let done = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    left = Math.max(0, left - (Date.now() - startedAt));
  };
  const start = () => {
    if (done || timer !== null) return;
    startedAt = Date.now();
    timer = setTimeout(() => {
      stop();
      done = true;
      onClose();
    }, left);
  };
  start();
  return {
    get paused() {
      return !done && timer === null;
    },
    remaining: () => (timer === null ? left : Math.max(0, left - (Date.now() - startedAt))),
    pause: stop,
    resume: start,
    cancel() {
      stop();
      done = true;
    },
  };
}

function savedCheck(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 56 56");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "prep-check");
  const ring = document.createElementNS(SVG_NS, "circle");
  ring.setAttribute("class", "prep-check__ring");
  for (const [name, value] of Object.entries({ cx: "28", cy: "28", r: "26" })) {
    ring.setAttribute(name, value);
  }
  const check = document.createElementNS(SVG_NS, "path");
  check.setAttribute("class", "prep-check__mark");
  check.setAttribute("d", "M18 28.8 25 35.8 38.5 21.5");
  check.setAttribute("pathLength", "1");
  svg.append(ring, check);
  return svg;
}

export function renderPrepSavedView(
  { result, source }: PrepSavedState,
  { onOpen, onDone, autoClose }: PrepSavedHandlers,
): HTMLElement {
  const countdown = h("span", { class: "prep-saved__countdown-bar" });
  // A re-render picks the bar up where the timer is.
  countdown.style.animationDuration = `${PREP_AUTO_CLOSE_MS}ms`;
  countdown.style.animationDelay = `${autoClose.remaining() - PREP_AUTO_CLOSE_MS}ms`;

  const card = h(
    "section",
    { class: "prep-saved", "data-source": source, "data-paused": autoClose.paused && "true" },
    savedCheck(),
    h(
      "div",
      { class: "prep-saved__text", role: "status" },
      h("h1", { class: "prep-saved__title" }, result.created ? "Page created" : "Page updated"),
      h("p", { class: "prep-saved__problem" }, result.title),
      h("p", { class: "prep-saved__location" }, "Saved to Interview Prep · DSA"),
    ),
    h(
      "div",
      { class: "prep-saved__actions" },
      h(
        "button",
        { type: "button", class: "button prep-ghost", onclick: () => onOpen() },
        "Open in Nightswatch",
      ),
      h("button", { type: "button", class: "button", onclick: () => onDone() }, "Done"),
    ),
    h("div", { class: "prep-saved__countdown", "aria-hidden": "true" }, countdown),
  );

  let hovered = false;
  let focused = false;
  const sync = () => {
    if (hovered || focused) {
      autoClose.pause();
      card.dataset.paused = "true";
    } else {
      autoClose.resume();
      delete card.dataset.paused;
    }
  };
  // `pointermove`, not `pointerenter`: a card that appears under a still pointer, as after a click
  // on Save, must not hold the panel open.
  card.addEventListener("pointermove", () => {
    if (hovered) return;
    hovered = true;
    sync();
  });
  card.addEventListener("pointerleave", () => {
    hovered = false;
    sync();
  });
  card.addEventListener("focusin", () => {
    focused = true;
    sync();
  });
  card.addEventListener("focusout", () => {
    focused = false;
    sync();
  });
  return card;
}
