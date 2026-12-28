import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import type { PrepDifficulty, PrepPageSummary } from "@nightswatch/shared";
import { FileText, Network } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { PREP_DIFFICULTY_META } from "./prep-meta";

type IconSize = "sm" | "lg";

const DIFFICULTY_TONES: Record<PrepDifficulty, string> = {
  easy: "text-success",
  medium: "text-warning",
  hard: "text-error",
};

const SIZES: Record<IconSize, { box: string; dot: string; emoji: string }> = {
  sm: { box: "size-4 rounded-[5px]", dot: "size-1.5", emoji: "text-sm" },
  lg: { box: "size-7 rounded-lg", dot: "size-3", emoji: "text-2xl" },
};

/** A DSA page shows its difficulty. A System Design page shows the emoji picked for it. */
export function PrepPageIcon({
  page,
  size = "sm",
}: { page: Pick<PrepPageSummary, "track" | "icon" | "difficulty">; size?: IconSize }) {
  const { box, dot, emoji } = SIZES[size];
  if (page.track === "dsa" && page.difficulty) {
    const { label } = PREP_DIFFICULTY_META[page.difficulty];
    return (
      <span
        role="img"
        aria-label={label}
        title={label}
        className={cn(
          "inline-flex shrink-0 items-center justify-center border border-current/40 bg-current/15",
          box,
          DIFFICULTY_TONES[page.difficulty],
        )}
      >
        <span className={cn("rounded-full bg-current", dot)} />
      </span>
    );
  }
  if (page.track === "system_design" && page.icon) {
    return (
      <span
        aria-hidden="true"
        className={cn("inline-flex shrink-0 items-center justify-center leading-none", box, emoji)}
      >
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
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const custom = parseEmoji(draft);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: MouseEvent) => {
      if (event.target instanceof Node && !containerRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", closeOutside);
    return () => document.removeEventListener("mousedown", closeOutside);
  }, [open]);

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  const pick = (icon: string | null) => {
    if (icon !== page.icon) onPick(icon);
    close();
  };
  const submitCustom = (event: FormEvent) => {
    event.preventDefault();
    if (custom) pick(custom);
  };

  return (
    <div
      ref={containerRef}
      className="relative shrink-0"
      onKeyDown={(event) => {
        if (!open || event.key !== "Escape") return;
        event.stopPropagation();
        close();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (next && !event.currentTarget.contains(next)) setOpen(false);
      }}
    >
      <Button
        ref={triggerRef}
        variant="ghost"
        size="icon"
        aria-label="Change page icon"
        title="Change page icon"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setDraft("");
          setOpen(!open);
        }}
      >
        <PrepPageIcon page={page} size="lg" />
      </Button>
      {open ? (
        // biome-ignore lint/a11y/useSemanticElements: a dialog element would need its browser styles undone.
        <div
          role="dialog"
          aria-label="Page icon"
          className="absolute top-full left-0 z-30 mt-1 w-max rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-md"
        >
          <div className="grid grid-cols-8 gap-0.5 text-base">
            {SYSTEM_DESIGN_ICONS.map(([emoji, label]) => (
              <Button
                key={emoji}
                variant={emoji === page.icon ? "secondary" : "ghost"}
                size="icon-sm"
                aria-label={label}
                aria-pressed={emoji === page.icon}
                title={label}
                onClick={() => pick(emoji)}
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
              <Button size="sm" variant="ghost" disabled={!page.icon} onClick={() => pick(null)}>
                Remove
              </Button>
            </span>
          </form>
        </div>
      ) : null}
    </div>
  );
}
