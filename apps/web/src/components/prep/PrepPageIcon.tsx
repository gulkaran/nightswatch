import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import type { PrepDifficulty, PrepPageSummary } from "@nightswatch/shared";
import { FileText, Network } from "lucide-react";
import { type FormEvent, useState } from "react";
import { PrepPopover } from "./PrepPopover";
import { PREP_DIFFICULTY_META } from "./prep-meta";

type IconSize = "sm" | "lg";

const DIFFICULTY_EMOJI: Record<PrepDifficulty, string> = {
  easy: "🟢",
  medium: "🟡",
  hard: "🔴",
};

const SIZES: Record<IconSize, { box: string; emoji: string }> = {
  sm: { box: "size-4", emoji: "text-sm" },
  lg: { box: "size-6", emoji: "translate-y-px text-[22px]" },
};

/** A DSA page shows its difficulty. A System Design page shows the emoji picked for it. */
export function PrepPageIcon({
  page,
  size = "sm",
}: { page: Pick<PrepPageSummary, "track" | "icon" | "difficulty">; size?: IconSize }) {
  const { box, emoji } = SIZES[size];
  const emojiClass = cn(
    "inline-flex shrink-0 select-none items-center justify-center leading-none",
    box,
    emoji,
  );
  if (page.track === "dsa" && page.difficulty) {
    const { label } = PREP_DIFFICULTY_META[page.difficulty];
    return (
      <span role="img" aria-label={label} title={label} className={emojiClass}>
        {DIFFICULTY_EMOJI[page.difficulty]}
      </span>
    );
  }
  if (page.track === "system_design" && page.icon) {
    return (
      <span aria-hidden="true" className={emojiClass}>
        {page.icon}
      </span>
    );
  }
  const Fallback = page.track === "dsa" ? FileText : Network;
  return <Fallback className={cn("shrink-0 text-icon-muted", box)} aria-hidden="true" />;
}

const SYSTEM_DESIGN_ICONS = [
  ["🔗", "Link"],
  ["🌐", "Globe"],
  ["🗄️", "Storage"],
  ["⚡", "Lightning"],
  ["📬", "Mailbox"],
  ["🔍", "Search"],
  ["💬", "Chat"],
  ["📺", "Video"],
  ["🗺️", "Map"],
  ["💳", "Payments"],
  ["🚗", "Rides"],
  ["🔔", "Notifications"],
  ["📊", "Analytics"],
  ["🔒", "Security"],
  ["☁️", "Cloud"],
  ["🧩", "Puzzle"],
  ["📡", "Satellite"],
  ["🛒", "Cart"],
  ["📁", "Files"],
  ["⚙️", "Gear"],
  ["🎯", "Target"],
  ["🧠", "Brain"],
  ["📱", "Mobile"],
  ["🏗️", "Construction"],
] as const;

/** Server limit on a page icon. */
const MAX_ICON_LENGTH = 16;

/** The first emoji in the text, or null when it does not start with one. */
export function parseEmoji(text: string): string | null {
  const [first] = new Intl.Segmenter().segment(text.trim());
  const emoji = first?.segment ?? "";
  return emoji.length <= MAX_ICON_LENGTH &&
    /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(emoji)
    ? emoji
    : null;
}

/** The icon beside a System Design title, which opens a picker to change it. */
export function PrepIconPicker({
  page,
  onPick,
}: { page: PrepPageSummary; onPick: (icon: string | null) => void }) {
  return (
    <PrepPopover
      label="Page icon"
      trigger={
        <Button variant="ghost" size="icon" aria-label="Change page icon" title="Change page icon">
          <PrepPageIcon page={page} size="lg" />
        </Button>
      }
    >
      {(close) => (
        <IconChoices
          current={page.icon}
          onPick={(icon) => {
            if (icon !== page.icon) onPick(icon);
            close();
          }}
        />
      )}
    </PrepPopover>
  );
}

function IconChoices({
  current,
  onPick,
}: { current: string | null; onPick: (icon: string | null) => void }) {
  const [draft, setDraft] = useState("");
  const custom = parseEmoji(draft);
  const submitCustom = (event: FormEvent) => {
    event.preventDefault();
    if (custom) onPick(custom);
  };

  return (
    <div className="p-2">
      <div className="grid grid-cols-8 gap-0.5 text-base">
        {SYSTEM_DESIGN_ICONS.map(([emoji, label]) => (
          <Button
            key={emoji}
            variant={emoji === current ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={label}
            aria-pressed={emoji === current}
            title={label}
            onClick={() => onPick(emoji)}
          >
            <span className="text-base leading-none">{emoji}</span>
          </Button>
        ))}
      </div>
      <form
        onSubmit={submitCustom}
        className="mt-2 flex items-center gap-1 border-t border-border pt-2"
      >
        <Input
          variant="subtle"
          size="sm"
          className="w-24"
          aria-label="Custom emoji"
          placeholder="Any emoji"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" size="sm" variant="secondary" disabled={!custom}>
          Use
        </Button>
        <span className="ml-auto">
          <Button size="sm" variant="ghost" disabled={!current} onClick={() => onPick(null)}>
            Remove
          </Button>
        </span>
      </form>
    </div>
  );
}
