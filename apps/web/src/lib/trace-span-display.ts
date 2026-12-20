import type { TailorTraceSpan } from "@nightswatch/shared";
import {
  AlertCircle,
  FileCheck2,
  FileText,
  FolderOpen,
  type LucideIcon,
  Pencil,
  Search,
  Terminal,
  Wrench,
} from "lucide-react";

/** How a trace span reads in a step list: its glyph, a human label, and its target. */
export interface TraceSpanDisplay {
  /** `provider` draws the run's provider mark; otherwise a Lucide icon. */
  glyph: { kind: "provider" } | { kind: "icon"; Icon: LucideIcon };
  label: string;
  /** The span's target, such as a file, a command, an op count, or an error. */
  detail: string | null;
  /** True when the detail is a path or command and reads best in monospace. */
  monoDetail: boolean;
}

interface ToolEntry {
  label: string;
  Icon: LucideIcon;
  monoDetail: boolean;
}

const READ: ToolEntry = { label: "Read file", Icon: FileText, monoDetail: true };
const EDIT: ToolEntry = { label: "Edit file", Icon: Pencil, monoDetail: true };
const WRITE: ToolEntry = { label: "Write file", Icon: Pencil, monoDetail: true };
const COMMAND: ToolEntry = { label: "Run command", Icon: Terminal, monoDetail: true };
const SEARCH: ToolEntry = { label: "Search", Icon: Search, monoDetail: true };
const FIND: ToolEntry = { label: "Find files", Icon: Search, monoDetail: true };
const LIST: ToolEntry = { label: "List folder", Icon: FolderOpen, monoDetail: true };

/** Tool names as the agentic runner emits them, keyed lowercase without any MCP prefix. */
const TOOLS: Record<string, ToolEntry> = {
  read: READ,
  read_file: READ,
  view_file: READ,
  edit: EDIT,
  multiedit: EDIT,
  edit_file: EDIT,
  replace_file_content: EDIT,
  multi_replace_file_content: EDIT,
  file_change: EDIT,
  write: WRITE,
  write_file: WRITE,
  write_to_file: WRITE,
  bash: COMMAND,
  shell: COMMAND,
  run_command: COMMAND,
  grep: SEARCH,
  grep_search: SEARCH,
  glob: FIND,
  find_by_name: FIND,
  ls: LIST,
  list_dir: LIST,
  apply_resume_edits: { label: "Apply resume edits", Icon: FileCheck2, monoDetail: false },
  apply_resume_document: { label: "Apply resume document", Icon: FileCheck2, monoDetail: true },
  resume_validate: { label: "Validate resume", Icon: FileCheck2, monoDetail: false },
};

const MODEL_TURN = /^model turn \d+$/i;

function stripMcpPrefix(name: string): string {
  return name.trim().replace(/^mcp__[^_]+__/, "");
}

function toolKey(name: string): string {
  return stripMcpPrefix(name).toLowerCase();
}

function resolveTool(name: string): ToolEntry | null {
  const key = toolKey(name);
  const exact = TOOLS[key];
  if (exact) {
    return exact;
  }
  for (const resumeTool of ["apply_resume_edits", "apply_resume_document", "resume_validate"]) {
    if (key.includes(resumeTool)) {
      return TOOLS[resumeTool] ?? null;
    }
  }
  return null;
}

/** `web_fetch` or `webFetch` becomes `Web fetch`. */
export function humanizeToolName(name: string): string {
  const words = stripMcpPrefix(name)
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_\-.]+/)
    .filter((word) => word.length > 0)
    .map((word) => word.toLowerCase());
  const sentence = words.join(" ");
  return sentence.length > 0 ? sentence[0]?.toUpperCase() + sentence.slice(1) : name;
}

function cleanDetail(detail: string | null): string | null {
  const trimmed = detail?.trim() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

/** Maps a trace span to the glyph, label, and target a step list shows for it. */
export function describeTraceSpan(span: TailorTraceSpan): TraceSpanDisplay {
  if (span.kind === "error" || span.name === "Error") {
    return {
      glyph: { kind: "icon", Icon: AlertCircle },
      label: "Error",
      detail: cleanDetail(span.error ?? span.detail),
      monoDetail: false,
    };
  }
  if (span.kind === "llm") {
    return {
      glyph: { kind: "provider" },
      label: MODEL_TURN.test(span.name.trim()) ? "Thinking" : span.name,
      detail: cleanDetail(span.detail),
      monoDetail: false,
    };
  }
  const tool = resolveTool(span.name);
  const detail = cleanDetail(span.status === "failed" ? (span.error ?? span.detail) : span.detail);
  if (tool) {
    return {
      glyph: { kind: "icon", Icon: tool.Icon },
      label: tool.label,
      detail,
      monoDetail: tool.monoDetail && span.status !== "failed",
    };
  }
  return {
    glyph: { kind: "icon", Icon: span.kind === "validate" ? FileCheck2 : Wrench },
    label: humanizeToolName(span.name),
    detail,
    monoDetail: false,
  };
}

/** Compact step duration: `340ms`, `1.2s`, `14s`, `2m 05s`. */
export function formatTraceDuration(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 1000) {
    return `${Math.round(clamped)}ms`;
  }
  const seconds = clamped / 1000;
  if (seconds < 10) {
    return `${seconds.toFixed(1)}s`;
  }
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  const mins = Math.floor(seconds / 60);
  const remSecs = Math.round(seconds % 60);
  return `${mins}m ${String(remSecs).padStart(2, "0")}s`;
}
