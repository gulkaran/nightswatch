import type { BadgeProps } from "@/components/ui/badge";
import { type PrepDifficulty, PrepDifficultySchema, type PrepTrack } from "@nightswatch/shared";

export const UNTITLED_PAGE = "Untitled";

export const PREP_TRACK_META = {
  dsa: { label: "DSA", path: "/prep/dsa" },
  system_design: { label: "System Design", path: "/prep/system-design" },
} as const satisfies Record<PrepTrack, { label: string; path: string }>;

export const PREP_DIFFICULTY_META: Record<
  PrepDifficulty,
  { label: string; badge: BadgeProps["variant"] }
> = {
  easy: { label: "Easy", badge: "matched" },
  medium: { label: "Medium", badge: "stretch" },
  hard: { label: "Hard", badge: "missing" },
};

export const PREP_DIFFICULTY_OPTIONS = PrepDifficultySchema.options.map((value) => ({
  value,
  label: PREP_DIFFICULTY_META[value].label,
}));

/** Page documents can hold pasted or captured links, so only web links become clickable. */
export function safeWebUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const url = URL.parse(value);
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url.href : null;
}

/** Outlines a block selected in the editor, only while the editor has focus. */
export const SELECTED_BLOCK_CLASS =
  "in-[.ProseMirror-focused]:ring-1 in-[.ProseMirror-focused]:ring-ring/50";
