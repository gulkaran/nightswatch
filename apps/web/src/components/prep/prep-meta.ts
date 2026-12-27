import type { BadgeProps } from "@/components/ui/badge";
import type { PrepDifficulty, PrepStatus, PrepTrack } from "@nightswatch/shared";

export const UNTITLED_PAGE = "Untitled";

export const PREP_TRACK_META = {
  dsa: { label: "DSA", path: "/prep/dsa" },
  system_design: { label: "System Design", path: "/prep/system-design" },
} as const satisfies Record<PrepTrack, { label: string; path: string }>;

type Meta = { label: string; badge: BadgeProps["variant"] };

export const PREP_STATUS_META: Record<PrepStatus, Meta> = {
  todo: { label: "Todo", badge: "secondary" },
  in_progress: { label: "In Progress", badge: "info" },
  solved: { label: "Solved", badge: "matched" },
  revisit: { label: "Revisit", badge: "stretch" },
};

export const PREP_DIFFICULTY_META: Record<PrepDifficulty, Meta> = {
  easy: { label: "Easy", badge: "matched" },
  medium: { label: "Medium", badge: "stretch" },
  hard: { label: "Hard", badge: "missing" },
};

function toOptions<T extends string>(meta: Record<T, Meta>) {
  return (Object.keys(meta) as T[]).map((value) => ({ value, label: meta[value].label }));
}

export const PREP_STATUS_OPTIONS = toOptions(PREP_STATUS_META);
export const PREP_DIFFICULTY_OPTIONS = toOptions(PREP_DIFFICULTY_META);

/** Page documents can hold pasted or captured links, so only web links become clickable. */
export function safeWebUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = URL.parse(value);
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url.href : null;
}

/** Outlines a block selected in the editor, only while the editor has focus. */
export const SELECTED_BLOCK_CLASS =
  "in-[.ProseMirror-focused]:ring-1 in-[.ProseMirror-focused]:ring-ring/50";
