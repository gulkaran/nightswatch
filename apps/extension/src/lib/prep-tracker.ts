import {
  type ExtensionPrepSource,
  type PrepDifficulty,
  parsePrepProblemUrl,
} from "@nightswatch/shared";

export interface PrepCaptureDraft {
  source: ExtensionPrepSource;
  slug: string;
  url: string;
  title: string;
  difficulty: PrepDifficulty | null;
  leetcodeNumber: number | null;
  problemHtml: string | null;
  solutionCode: string | null;
  language: string | null;
  runtime: string | null;
  memory: string | null;
}

export interface AcceptedVerdictResult {
  accepted: boolean;
  runtime: string | null;
  memory: string | null;
}

export type PrepTrackerState = "idle" | "armed" | "triggered";

export interface PrepTrackerOptions {
  armWindowMs?: number;
}

export interface PrepTrackerHandle {
  readonly state: PrepTrackerState;
  syncUrl(): void;
  reset(): void;
  destroy(): void;
}

export const PREP_ARM_WINDOW_MS = 45_000;

const MAX_HTML_LENGTH = 200_000;
const MAX_CODE_LENGTH = 200_000;

const SUBMIT_LABEL_RE = /^submit(?:\s+(?:code|solution))?$/i;
const RUN_LABEL_RE = /\brun\b/i;

const REJECTION_VERDICT_RE =
  /\b(wrong answer|time limit exceeded|memory limit exceeded|runtime error|compile error|compilation error|output limit exceeded|internal error|failed|rejected|pending|judging|running)\b/i;
const ACCEPTANCE_STATS_RE = /\bacceptance\s+rate\b/i;
const EXACT_ACCEPTED_RE = /^accepted$/i;
const WORD_ACCEPTED_RE = /\baccepted\b/i;
const NEETCODE_ALL_PASSED_RE = /\ball\s+test\s+cases?\s+passed\b/i;
const EXACT_NEETCODE_PASSED_RE = /^(?:accepted|all\s+test\s+cases?\s+passed!?|passed!?)$/i;

const DESCRIPTION_SELECTORS =
  '[data-track-load="description_content"], .elfjS, .question-content, .problem-description';
const EDITOR_SELECTORS = ".monaco-editor, .cm-editor";

const LANGUAGE_MAP: Record<string, string> = {
  python: "python",
  python3: "python",
  "python 3": "python",
  py: "python",
  py3: "python",
  typescript: "typescript",
  ts: "typescript",
  javascript: "javascript",
  js: "javascript",
  "node.js": "javascript",
  nodejs: "javascript",
  "c++": "cpp",
  cpp: "cpp",
  "c#": "csharp",
  csharp: "csharp",
  cs: "csharp",
  c: "c",
  java: "java",
  go: "go",
  golang: "go",
  rust: "rust",
  rs: "rust",
  kotlin: "kotlin",
  kt: "kotlin",
  swift: "swift",
  ruby: "ruby",
  rb: "ruby",
  scala: "scala",
  php: "php",
  dart: "dart",
  elixir: "elixir",
  erlang: "erlang",
  racket: "racket",
  sql: "sql",
  mysql: "sql",
  postgresql: "sql",
  "ms sql server": "sql",
  oracle: "sql",
  bash: "bash",
  shell: "bash",
};

function normalizeSpace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Collects visible text from an element with spaces between separate DOM text nodes so adjacent flex/grid spans don't mash tokens together. */
function readableText(el: Element): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      const value = normalizeSpace(node.nodeValue ?? "");
      if (value) parts.push(value);
      return;
    }
    if (node.nodeType === 1) {
      const childEl = node as Element;
      if (
        childEl.hasAttribute("hidden") ||
        childEl.getAttribute("aria-hidden") === "true" ||
        (childEl as HTMLElement).style?.display === "none" ||
        (childEl as HTMLElement).style?.visibility === "hidden"
      ) {
        return;
      }
      for (const child of Array.from(childEl.childNodes)) {
        walk(child);
      }
    }
  };
  walk(el);
  return parts.join(" ");
}

function normalizeCodeLine(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/\u200b/g, "");
}

function normalizeCodeBlock(text: string): string | null {
  const normalized = text
    .replace(/\r\n/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/\u200b/g, "")
    .replace(/^\n+|\n+$/g, "");
  if (!normalized.trim()) return null;
  return normalized.slice(0, MAX_CODE_LENGTH);
}

function asElement(target: EventTarget | null): Element | null {
  if (!target || typeof target !== "object" || !("nodeType" in target)) {
    return null;
  }
  const node = target as Node;
  if (node.nodeType === 1) {
    return node as Element;
  }
  if (node.nodeType === 3) {
    return node.parentElement;
  }
  return null;
}

function isHidden(el: Element, doc: Document): boolean {
  const view = doc.defaultView;
  let current: Element | null = el;
  while (current) {
    if (current.hasAttribute("hidden") || current.getAttribute("aria-hidden") === "true") {
      return true;
    }
    const style = (current as HTMLElement).style;
    if (style?.display === "none" || style?.visibility === "hidden") {
      return true;
    }
    if (view?.getComputedStyle) {
      const computed = view.getComputedStyle(current);
      if (computed.display === "none" || computed.visibility === "hidden") {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
}

function isInsideDescription(el: Element): boolean {
  return el.closest(DESCRIPTION_SELECTORS) !== null;
}

function isDisabledControl(el: Element): boolean {
  return el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true";
}

function isInsideEditor(el: Element): boolean {
  return el.closest(EDITOR_SELECTORS) !== null;
}

/** Detects clicking a Submit button on LeetCode or NeetCode (never Run / Run Code). */
export function isSubmitTriggerElement(
  target: EventTarget | null,
  source: ExtensionPrepSource,
): boolean {
  const el = asElement(target);
  if (!el) return false;

  if (source === "leetcode") {
    const known = el.closest(
      '[data-e2e-locator="console-submit-button"], [data-cy="submit-code-btn"]',
    );
    if (known) {
      return !isDisabledControl(known);
    }
  }

  const button = el.closest('button, [role="button"], input[type="submit"]');
  if (!button || isDisabledControl(button)) {
    return false;
  }

  const rawText =
    button.tagName.toLowerCase() === "input"
      ? (button as HTMLInputElement).value
      : (button.textContent ?? "");
  const label = normalizeSpace(rawText);

  if (label) {
    if (RUN_LABEL_RE.test(label)) return false;
    return SUBMIT_LABEL_RE.test(label);
  }

  const ariaLabel = normalizeSpace(button.getAttribute("aria-label") ?? "");
  if (!ariaLabel || RUN_LABEL_RE.test(ariaLabel)) return false;
  return SUBMIT_LABEL_RE.test(ariaLabel);
}

/** Detects Cmd+Enter (macOS) or Ctrl+Enter (Windows/Linux) submission shortcut. */
export function isSubmitShortcut(event: KeyboardEvent): boolean {
  return (
    (event.key === "Enter" || event.code === "Enter" || event.code === "NumpadEnter") &&
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey
  );
}

function extractMetricsFromText(text: string): { runtime: string | null; memory: string | null } {
  const labeledRuntime = /runtime\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*ms(?![a-z])/i.exec(text);
  const standaloneRuntime = /(?<!\d)(\d+(?:\.\d+)?)\s*ms(?![a-z])/i.exec(text);
  const runtimeMatch = labeledRuntime ?? standaloneRuntime;
  const runtime = runtimeMatch?.[1] ? `${runtimeMatch[1]} ms` : null;

  const labeledMemory = /memory\s*[:\-]?\s*(\d+(?:\.\d+)?)\s*(MB|KB)(?![a-z])/i.exec(text);
  const standaloneMemory = /(?<!\d)(\d+(?:\.\d+)?)\s*(MB|KB)(?![a-z])/i.exec(text);
  const memoryMatch = labeledMemory ?? standaloneMemory;
  const memory =
    memoryMatch?.[1] && memoryMatch[2] ? `${memoryMatch[1]} ${memoryMatch[2].toUpperCase()}` : null;

  return { runtime, memory };
}

function findMetricsScope(el: Element): Element {
  const explicit = el.closest(
    '[data-e2e-locator="submission-detail"], [data-testid*="submission"], [class*="submission-result"], [class*="result-container"], [class*="verdict"], [class*="submission"]',
  );
  if (explicit && !explicit.querySelector(DESCRIPTION_SELECTORS)) {
    return explicit;
  }

  let scope: Element = el;
  let parent = el.parentElement;
  for (let depth = 0; depth < 4 && parent; depth += 1) {
    const tag = parent.tagName.toLowerCase();
    if (tag === "body" || tag === "html") break;
    if (parent.querySelector(DESCRIPTION_SELECTORS)) break;
    const len = (parent.textContent ?? "").length;
    if (len > 4000) break;
    scope = parent;
    const metrics = extractMetricsFromText(readableText(scope));
    if (metrics.runtime && metrics.memory) break;
    parent = parent.parentElement;
  }
  return scope;
}

function hasFailingFraction(text: string): boolean {
  const fractionRe = /(?<!\d)(\d+)\s*\/\s*(\d+)(?!\d)/g;
  for (const match of text.matchAll(fractionRe)) {
    const passed = Number(match[1]);
    const total = Number(match[2]);
    if (total === 0 || passed < total) {
      return true;
    }
  }
  return false;
}

interface VerdictMatch {
  element: Element;
  runtime: string | null;
  memory: string | null;
  signature: string;
}

function buildVerdictMatch(el: Element): VerdictMatch {
  const scope = findMetricsScope(el);
  const scopeText = readableText(scope);
  const { runtime, memory } = extractMetricsFromText(scopeText);
  const elText = readableText(el);
  const signature = `${elText}|${runtime ?? ""}|${memory ?? ""}|${scopeText.slice(0, 240)}`;
  return { element: el, runtime, memory, signature };
}

function findLeetCodeAcceptedVerdict(doc: Document): VerdictMatch | null {
  const directNodes = doc.querySelectorAll('[data-e2e-locator="submission-result"]');
  for (const el of directNodes) {
    if (isHidden(el, doc)) continue;
    const text = readableText(el);
    if (!text) continue;
    if (REJECTION_VERDICT_RE.test(text)) continue;
    if (WORD_ACCEPTED_RE.test(text)) {
      return buildVerdictMatch(el);
    }
  }

  const containerSelector =
    '[data-e2e-locator*="submission"], [class*="submission-result"], [class*="result-container"], [class*="submission"], [role="status"], [role="alert"]';
  const containers = doc.querySelectorAll(containerSelector);
  for (const container of containers) {
    if (isHidden(container, doc) || isInsideDescription(container)) continue;
    const containerText = readableText(container);
    if (!containerText || containerText.length > 4000) continue;
    if (ACCEPTANCE_STATS_RE.test(containerText) || REJECTION_VERDICT_RE.test(containerText)) {
      continue;
    }

    const candidates = [
      container,
      ...container.querySelectorAll("h1, h2, h3, h4, span, div, p, strong"),
    ];
    for (const candidate of candidates) {
      if (isHidden(candidate, doc)) continue;
      const text = readableText(candidate);
      if (EXACT_ACCEPTED_RE.test(text)) {
        return buildVerdictMatch(candidate);
      }
    }
  }

  return null;
}

function findNeetCodeAcceptedVerdict(doc: Document): VerdictMatch | null {
  const containerSelector =
    '[data-e2e-locator="submission-result"], [data-testid*="submission"], [data-testid*="result"], [data-testid*="verdict"], [class*="submission"], [class*="result"], [class*="verdict"], [class*="output"], [class*="console"], [role="status"], [role="alert"]';
  const containers = doc.querySelectorAll(containerSelector);

  for (const container of containers) {
    if (isHidden(container, doc) || isInsideDescription(container) || isInsideEditor(container)) {
      continue;
    }
    const containerText = readableText(container);
    if (!containerText || containerText.length > 4000) continue;
    if (
      ACCEPTANCE_STATS_RE.test(containerText) ||
      REJECTION_VERDICT_RE.test(containerText) ||
      hasFailingFraction(containerText)
    ) {
      continue;
    }

    const candidates = [
      container,
      ...container.querySelectorAll("h1, h2, h3, h4, span, div, p, strong"),
    ];
    for (const candidate of candidates) {
      if (isHidden(candidate, doc)) continue;
      const text = readableText(candidate);
      if (EXACT_NEETCODE_PASSED_RE.test(text)) {
        return buildVerdictMatch(candidate);
      }
    }

    if (WORD_ACCEPTED_RE.test(containerText) || NEETCODE_ALL_PASSED_RE.test(containerText)) {
      return buildVerdictMatch(container);
    }
  }

  const headings = doc.querySelectorAll("h1, h2, h3, h4");
  for (const heading of headings) {
    if (isHidden(heading, doc) || isInsideDescription(heading) || isInsideEditor(heading)) continue;
    const text = readableText(heading);
    if (EXACT_ACCEPTED_RE.test(text) || NEETCODE_ALL_PASSED_RE.test(text)) {
      const scope = findMetricsScope(heading);
      const scopeText = readableText(scope);
      if (
        !ACCEPTANCE_STATS_RE.test(scopeText) &&
        !REJECTION_VERDICT_RE.test(scopeText) &&
        !hasFailingFraction(scopeText)
      ) {
        return buildVerdictMatch(heading);
      }
    }
  }

  return null;
}

function findAcceptedVerdict(doc: Document, source: ExtensionPrepSource): VerdictMatch | null {
  return source === "leetcode"
    ? findLeetCodeAcceptedVerdict(doc)
    : findNeetCodeAcceptedVerdict(doc);
}

/** Detects whether a visible Accepted/passing verdict is currently shown on the page. */
export function detectAcceptedVerdict(
  doc: Document,
  source: ExtensionPrepSource,
): AcceptedVerdictResult {
  const match = findAcceptedVerdict(doc, source);
  if (!match) {
    return { accepted: false, runtime: null, memory: null };
  }
  return {
    accepted: true,
    runtime: match.runtime,
    memory: match.memory,
  };
}

function humanizeSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function parseNumberedTitle(raw: string): { title: string; leetcodeNumber: number | null } {
  const cleaned = normalizeSpace(raw);
  const match = /^(\d+)\.\s*(.+)$/.exec(cleaned);
  if (match?.[1] && match[2]) {
    const num = Number.parseInt(match[1], 10);
    if (Number.isInteger(num) && num > 0) {
      return { title: match[2].trim(), leetcodeNumber: num };
    }
  }
  return { title: cleaned, leetcodeNumber: null };
}

function stripSiteSuffix(title: string, source: ExtensionPrepSource): string {
  const pattern =
    source === "leetcode" ? /\s*[-–|]\s*LeetCode(?:\s+.*)?$/i : /\s*[-–|]\s*NeetCode(?:\s+.*)?$/i;
  return normalizeSpace(title.replace(pattern, ""));
}

function extractTitle(
  doc: Document,
  source: ExtensionPrepSource,
  slug: string,
): { title: string; leetcodeNumber: number | null } {
  const candidates: string[] = [];

  if (source === "leetcode") {
    const cyTitle = doc.querySelector('[data-cy="question-title"]');
    if (cyTitle) {
      const text = normalizeSpace(cyTitle.textContent ?? "");
      if (text) candidates.push(text);
    }

    const problemLinks = doc.querySelectorAll('a[href*="/problems/"]');
    const slugLower = slug.toLowerCase();
    for (const link of problemLinks) {
      if (isHidden(link, doc)) continue;
      const href = (link.getAttribute("href") ?? "").toLowerCase();
      const text = normalizeSpace(link.textContent ?? "");
      if (!text || /^(problems|description|editorial|solutions|submissions)$/i.test(text)) {
        continue;
      }
      if (href.includes(`/problems/${slugLower}`)) {
        candidates.push(text);
        break;
      }
    }

    if (candidates.length === 0) {
      const headingLinks = doc.querySelectorAll(
        'h1 a[href*="/problems/"], h2 a[href*="/problems/"], [class*="title"] a[href*="/problems/"]',
      );
      for (const link of headingLinks) {
        if (isHidden(link, doc)) continue;
        const text = normalizeSpace(link.textContent ?? "");
        if (text) {
          candidates.push(text);
          break;
        }
      }
    }
  } else {
    for (const selector of [".problem-title", "h1"]) {
      const nodes = doc.querySelectorAll(selector);
      for (const node of nodes) {
        if (isHidden(node, doc)) continue;
        const text = normalizeSpace(node.textContent ?? "");
        if (text && !/^neetcode$/i.test(text)) {
          candidates.push(text);
          break;
        }
      }
      if (candidates.length > 0) break;
    }
  }

  const docTitle = stripSiteSuffix(doc.title ?? "", source);
  if (docTitle && !/^(leetcode|neetcode)$/i.test(docTitle)) {
    candidates.push(docTitle);
  }

  for (const raw of candidates) {
    const parsed = parseNumberedTitle(raw);
    if (parsed.title) {
      return parsed;
    }
  }

  return { title: humanizeSlug(slug), leetcodeNumber: null };
}

function parseDifficultyValue(raw: string): PrepDifficulty | null {
  const cleaned = normalizeSpace(raw).toLowerCase();
  if (cleaned === "easy" || cleaned === "medium" || cleaned === "hard") {
    return cleaned;
  }
  return null;
}

function extractDifficulty(doc: Document): PrepDifficulty | null {
  const explicitSelectors = [
    "[diff]",
    "[data-difficulty]",
    '[class*="text-difficulty-easy"]',
    '[class*="text-difficulty-medium"]',
    '[class*="text-difficulty-hard"]',
    '[class*="difficulty"]',
  ];

  for (const selector of explicitSelectors) {
    for (const el of doc.querySelectorAll(selector)) {
      if (isHidden(el, doc) || isInsideEditor(el)) continue;
      const fromAttr = parseDifficultyValue(
        el.getAttribute("diff") ?? el.getAttribute("data-difficulty") ?? "",
      );
      if (fromAttr) return fromAttr;
      const fromText = parseDifficultyValue(el.textContent ?? "");
      if (fromText) return fromText;
      const className = el.getAttribute("class") ?? "";
      const fromClass = /text-difficulty-(easy|medium|hard)/i.exec(className)?.[1];
      if (fromClass) return fromClass.toLowerCase() as PrepDifficulty;
    }
  }

  const fallbackNodes = doc.querySelectorAll("span, div, p, button");
  for (const el of fallbackNodes) {
    if (el.children.length > 0) continue;
    if (isHidden(el, doc) || isInsideDescription(el) || isInsideEditor(el)) continue;
    const parsed = parseDifficultyValue(el.textContent ?? "");
    if (parsed) return parsed;
  }

  return null;
}

function sanitizeDescriptionHtml(el: Element): string | null {
  const clone = el.cloneNode(true) as Element;
  for (const forbidden of clone.querySelectorAll("script, style, iframe")) {
    forbidden.remove();
  }
  const html = clone.innerHTML.trim();
  if (!html) return null;
  return html.slice(0, MAX_HTML_LENGTH);
}

function extractProblemHtml(doc: Document, source: ExtensionPrepSource): string | null {
  const primarySelectors =
    source === "leetcode"
      ? ['[data-track-load="description_content"]', ".elfjS"]
      : [".question-content", ".problem-description"];

  for (const selector of primarySelectors) {
    const el = doc.querySelector(selector);
    if (el && !isHidden(el, doc)) {
      const html = sanitizeDescriptionHtml(el);
      if (html) return html;
    }
  }

  const fallbackSelectors =
    source === "leetcode"
      ? ['[class*="description-content"]', '[class*="question-content"]', '[class*="description"]']
      : [
          '[class*="question-content"]',
          '[class*="problem-description"]',
          '[class*="description"]',
          "article",
        ];

  for (const selector of fallbackSelectors) {
    for (const el of doc.querySelectorAll(selector)) {
      if (isHidden(el, doc) || isInsideEditor(el)) continue;
      const tag = el.tagName.toLowerCase();
      if (tag === "button" || tag === "a" || el.getAttribute("role") === "tab") continue;
      const textLen = normalizeSpace(el.textContent ?? "").length;
      const hasMarkup = el.querySelector("p, pre, ul, ol, code") !== null;
      if (!hasMarkup && textLen < 20) continue;
      const html = sanitizeDescriptionHtml(el);
      if (html) return html;
    }
  }

  return null;
}

function extractMonacoCode(viewLines: Element): string | null {
  const lines = Array.from(viewLines.querySelectorAll(".view-line"));
  if (lines.length === 0) {
    return normalizeCodeBlock(viewLines.textContent ?? "");
  }
  const indexed = lines.map((line, index) => {
    const rawTop = (line as HTMLElement).style?.top ?? "";
    const parsedTop = Number.parseFloat(rawTop);
    return {
      line,
      index,
      hasTop: rawTop.length > 0 && Number.isFinite(parsedTop),
      top: parsedTop,
    };
  });
  if (indexed.every((item) => item.hasTop)) {
    indexed.sort((a, b) => a.top - b.top || a.index - b.index);
  }
  const joined = indexed.map(({ line }) => normalizeCodeLine(line.textContent ?? "")).join("\n");
  return normalizeCodeBlock(joined);
}

function extractCodeMirrorCode(cmContent: Element): string | null {
  const lines = Array.from(cmContent.querySelectorAll(".cm-line"));
  if (lines.length > 0) {
    const joined = lines.map((line) => normalizeCodeLine(line.textContent ?? "")).join("\n");
    return normalizeCodeBlock(joined);
  }
  return normalizeCodeBlock(cmContent.textContent ?? "");
}

function extractSolutionCode(doc: Document): string | null {
  const submissionCode = doc.querySelector('[data-e2e-locator="submission-code"]');
  if (submissionCode && !isHidden(submissionCode, doc)) {
    const viewLines = submissionCode.querySelector(".view-lines");
    const code = viewLines
      ? extractMonacoCode(viewLines)
      : normalizeCodeBlock(submissionCode.textContent ?? "");
    if (code) return code;
  }

  const submissionPreBlocks = doc.querySelectorAll(
    '[data-e2e-locator*="submission"] pre code, [class*="submission"] pre code, [class*="submission"] pre',
  );
  for (const block of submissionPreBlocks) {
    if (isHidden(block, doc) || isInsideDescription(block)) continue;
    const code = normalizeCodeBlock(block.textContent ?? "");
    if (code) return code;
  }

  const monacoViewLines = doc.querySelector(".monaco-editor .view-lines, .view-lines");
  if (monacoViewLines && !isHidden(monacoViewLines, doc)) {
    const code = extractMonacoCode(monacoViewLines);
    if (code) return code;
  }

  const cmContent = doc.querySelector(".cm-editor .cm-content, .cm-content");
  if (cmContent && !isHidden(cmContent, doc)) {
    const code = extractCodeMirrorCode(cmContent);
    if (code) return code;
  }

  const textareas = doc.querySelectorAll("textarea");
  for (const textarea of textareas) {
    if (isInsideDescription(textarea)) continue;
    if (textarea.classList.contains("inputarea")) continue;
    if (isHidden(textarea, doc)) continue;
    const code = normalizeCodeBlock(textarea.value);
    if (code) return code;
  }

  return null;
}

export function normalizePrepLanguage(raw: string): string | null {
  const cleaned = normalizeSpace(raw).toLowerCase();
  if (!cleaned) return null;
  if (cleaned in LANGUAGE_MAP) {
    return LANGUAGE_MAP[cleaned] ?? null;
  }
  const stripped = cleaned.replace(/^language-/, "");
  if (stripped in LANGUAGE_MAP) {
    return LANGUAGE_MAP[stripped] ?? null;
  }
  return null;
}

function extractLanguageFromClass(el: Element): string | null {
  const className = el.getAttribute("class") ?? "";
  const match = /\blanguage-([a-z0-9#+-]+)\b/i.exec(className);
  return match?.[1] ? normalizePrepLanguage(match[1]) : null;
}

function extractLanguage(doc: Document): string | null {
  const submissionCodeNodes = doc.querySelectorAll(
    '[data-e2e-locator="submission-code"] code[class*="language-"], [data-e2e-locator="submission-code"][data-language], [class*="submission"] pre code[class*="language-"]',
  );
  for (const node of submissionCodeNodes) {
    if (isHidden(node, doc) || isInsideDescription(node)) continue;
    const fromAttr = normalizePrepLanguage(node.getAttribute("data-language") ?? "");
    if (fromAttr) return fromAttr;
    const fromClass = extractLanguageFromClass(node);
    if (fromClass) return fromClass;
  }

  const explicitSelectors = [
    '[data-e2e-locator="code-editor-lang-selector"]',
    '[data-cy="lang-select"]',
    "[data-mode-id]",
    "[data-language]",
    'select[aria-label*="lang" i]',
    'select[name*="lang" i]',
    '[class*="lang-select"]',
    '[class*="language-select"]',
  ];
  for (const selector of explicitSelectors) {
    for (const el of doc.querySelectorAll(selector)) {
      if (isInsideDescription(el)) continue;
      for (const attr of ["data-mode-id", "data-language"]) {
        const val = el.getAttribute(attr);
        if (val) {
          const normalized = normalizePrepLanguage(val);
          if (normalized) return normalized;
        }
      }
      if (el.tagName.toLowerCase() === "select") {
        const select = el as HTMLSelectElement;
        const selected = select.options[select.selectedIndex];
        const fromOption = normalizePrepLanguage(selected?.textContent ?? select.value ?? "");
        if (fromOption) return fromOption;
      }
      if (!isHidden(el, doc)) {
        const normalized = normalizePrepLanguage(el.textContent ?? "");
        if (normalized) return normalized;
      }
    }
  }

  for (const codeEl of doc.querySelectorAll('pre code[class*="language-"]')) {
    if (isHidden(codeEl, doc) || isInsideDescription(codeEl)) continue;
    const fromClass = extractLanguageFromClass(codeEl);
    if (fromClass) return fromClass;
  }

  for (const control of doc.querySelectorAll('button, [role="combobox"], select')) {
    if (isHidden(control, doc) || isInsideDescription(control)) continue;
    const rawText =
      control.tagName.toLowerCase() === "select"
        ? ((control as HTMLSelectElement).options[(control as HTMLSelectElement).selectedIndex]
            ?.textContent ?? (control as HTMLSelectElement).value)
        : (control.textContent ?? "");
    const cleaned = normalizeSpace(rawText);
    // Avoid mistaking a single-letter icon button like "C" for C language outside explicit selectors.
    if (cleaned.length <= 1) continue;
    const normalized = normalizePrepLanguage(cleaned);
    if (normalized) return normalized;
  }

  return null;
}

/** Extracts a full capture draft from a LeetCode or NeetCode problem document. */
export function extractPrepDraftFromDocument(doc: Document, href: string): PrepCaptureDraft | null {
  const parsed = parsePrepProblemUrl(href);
  if (!parsed) return null;

  const { title, leetcodeNumber } = extractTitle(doc, parsed.source, parsed.slug);
  const difficulty = extractDifficulty(doc);
  const problemHtml = extractProblemHtml(doc, parsed.source);
  const solutionCode = extractSolutionCode(doc);
  const language = extractLanguage(doc);
  const verdict = detectAcceptedVerdict(doc, parsed.source);

  return {
    source: parsed.source,
    slug: parsed.slug,
    url: parsed.canonicalUrl,
    title,
    difficulty,
    leetcodeNumber,
    problemHtml,
    solutionCode,
    language,
    runtime: verdict.accepted ? verdict.runtime : null,
    memory: verdict.accepted ? verdict.memory : null,
  };
}

/**
 * Silent submit-intent tracker for LeetCode and NeetCode.
 *
 * State machine:
 * - `idle`: Completely silent. Only listens for Submit clicks or Cmd/Ctrl+Enter.
 * - `armed`: Watches DOM mutations for up to `armWindowMs` (default 45s) for a fresh
 *   Accepted verdict that was not already present before submit.
 * - `triggered`: Dedupes within the same submit cycle, emits `onAccepted(draft)` once,
 *   then returns immediately to `idle` ready for subsequent submissions or navigations.
 */
export function createPrepTracker(
  doc: Document,
  win: Window,
  onAccepted: (draft: PrepCaptureDraft) => void,
  options: PrepTrackerOptions = {},
): PrepTrackerHandle {
  const armWindowMs = options.armWindowMs ?? PREP_ARM_WINDOW_MS;

  let state: PrepTrackerState = "idle";
  let currentProblemKey = problemKeyOf(win.location.href);
  let armedProblemKey: string | null = null;
  let armedHref: string | null = null;
  let baselineElement: Element | null = null;
  let baselineSignature: string | null = null;
  let sawClearedSinceArm = false;
  let observer: MutationObserver | null = null;
  let armTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  function problemKeyOf(href: string): string | null {
    const parsed = parsePrepProblemUrl(href);
    return parsed ? `${parsed.source}:${parsed.slug}` : null;
  }

  function stopWatching(): void {
    observer?.disconnect();
    observer = null;
    if (armTimer !== null) {
      clearTimeout(armTimer);
      armTimer = null;
    }
    armedProblemKey = null;
    armedHref = null;
    baselineElement = null;
    baselineSignature = null;
    sawClearedSinceArm = false;
  }

  function reset(): void {
    stopWatching();
    state = "idle";
  }

  function syncProblemIdentity(): boolean {
    const nextKey = problemKeyOf(win.location.href);
    if (nextKey !== currentProblemKey) {
      currentProblemKey = nextKey;
      reset();
      return true;
    }
    return false;
  }

  function evaluateVerdict(): void {
    if (destroyed || state !== "armed") return;
    if (syncProblemIdentity()) return;

    const parsed = parsePrepProblemUrl(win.location.href);
    if (!parsed || `${parsed.source}:${parsed.slug}` !== armedProblemKey) {
      reset();
      return;
    }

    const verdict = findAcceptedVerdict(doc, parsed.source);
    if (!verdict) {
      sawClearedSinceArm = true;
      return;
    }

    if (baselineElement && !baselineElement.isConnected) {
      sawClearedSinceArm = true;
    }

    const isFresh =
      baselineElement === null ||
      sawClearedSinceArm ||
      verdict.element !== baselineElement ||
      verdict.signature !== baselineSignature ||
      win.location.href !== armedHref;

    if (!isFresh) {
      return;
    }

    state = "triggered";
    stopWatching();

    const draft = extractPrepDraftFromDocument(doc, win.location.href);
    state = "idle";
    if (draft) {
      onAccepted({
        ...draft,
        runtime: draft.runtime ?? verdict.runtime,
        memory: draft.memory ?? verdict.memory,
      });
    }
  }

  function arm(): void {
    if (destroyed) return;
    syncProblemIdentity();
    const parsed = parsePrepProblemUrl(win.location.href);
    if (!parsed) return;

    const existing = findAcceptedVerdict(doc, parsed.source);
    stopWatching();

    state = "armed";
    armedProblemKey = `${parsed.source}:${parsed.slug}`;
    armedHref = win.location.href;
    baselineElement = existing?.element ?? null;
    baselineSignature = existing?.signature ?? null;
    sawClearedSinceArm = existing === null;

    const root = doc.body ?? doc.documentElement;
    const ObserverCtor =
      (win as Window & { MutationObserver?: typeof MutationObserver }).MutationObserver ??
      globalThis.MutationObserver;
    if (root && ObserverCtor) {
      const nextObserver = new ObserverCtor(() => {
        evaluateVerdict();
      });
      observer = nextObserver;
      nextObserver.observe(root, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["hidden", "style", "class", "aria-hidden"],
      });
    }

    armTimer = setTimeout(() => {
      if (state === "armed") {
        reset();
      }
    }, armWindowMs);
  }

  function handleClick(event: Event): void {
    if (destroyed) return;
    syncProblemIdentity();
    const parsed = parsePrepProblemUrl(win.location.href);
    if (!parsed) return;
    if (isSubmitTriggerElement(event.target, parsed.source)) {
      arm();
    }
  }

  function handleKeydown(event: Event): void {
    if (destroyed) return;
    syncProblemIdentity();
    const parsed = parsePrepProblemUrl(win.location.href);
    if (!parsed) return;
    if (isSubmitShortcut(event as KeyboardEvent)) {
      arm();
    }
  }

  function syncUrl(): void {
    if (destroyed) return;
    const changedProblem = syncProblemIdentity();
    if (!changedProblem && state === "armed") {
      evaluateVerdict();
    }
  }

  doc.addEventListener("click", handleClick, true);
  doc.addEventListener("keydown", handleKeydown, true);
  win.addEventListener("popstate", syncUrl);
  win.addEventListener("hashchange", syncUrl);

  return {
    get state() {
      return state;
    },
    syncUrl,
    reset,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      reset();
      doc.removeEventListener("click", handleClick, true);
      doc.removeEventListener("keydown", handleKeydown, true);
      win.removeEventListener("popstate", syncUrl);
      win.removeEventListener("hashchange", syncUrl);
    },
  };
}
