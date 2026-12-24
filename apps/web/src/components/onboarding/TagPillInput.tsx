import { EnterKeyButton } from "@/components/onboarding/EnterKeyButton";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/cn";
import { X } from "lucide-react";
import { type KeyboardEvent, useState } from "react";

export interface TagPillInputProps {
  id: string;
  label: string;
  values: readonly string[];
  placeholder?: string;
  tone?: "blue" | "gray";
  compact?: boolean;
  onChange: (next: string[]) => void;
}

function splitAndClean(raw: string): string[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Pill/tag input: pressing Enter adds one or more comma-separated entries as removable pills
 * below a cleared input. Hovering or focusing a pill reveals its remove control.
 */
export function TagPillInput({
  id,
  label,
  values,
  placeholder,
  tone = "blue",
  compact = false,
  onChange,
}: TagPillInputProps) {
  const [draft, setDraft] = useState("");

  const commitDraft = (raw: string) => {
    const incoming = splitAndClean(raw);
    if (incoming.length === 0) {
      return;
    }
    const existingLower = new Set(values.map((item) => item.toLowerCase()));
    const merged = [...values];
    for (const item of incoming) {
      if (!existingLower.has(item.toLowerCase())) {
        existingLower.add(item.toLowerCase());
        merged.push(item);
      }
    }
    onChange(merged);
    setDraft("");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      commitDraft(draft);
    }
  };

  const handleRemove = (target: string) => {
    onChange(values.filter((item) => item !== target));
  };

  return (
    <div className={compact ? "space-y-1.5" : "space-y-2"}>
      <label
        htmlFor={id}
        className={cn("block font-medium text-foreground", compact ? "text-[13px]" : "text-sm")}
      >
        {label}
      </label>

      <Input
        id={id}
        variant="subtle"
        size={compact ? "default" : "lg"}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={() => {
          if (draft.trim().length > 0) {
            commitDraft(draft);
          }
        }}
        placeholder={placeholder}
        endAdornment={
          <EnterKeyButton
            label={`Add to ${label.toLowerCase()}`}
            disabled={draft.trim().length === 0}
            onPress={() => commitDraft(draft)}
          />
        }
      />

      {values.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {values.map((item) => (
            <span
              key={item}
              className={cn(
                "inline-flex items-center rounded-full border font-medium transition-colors",
                compact ? "gap-1 py-0.5 pr-1 pl-2 text-xs" : "gap-1.5 py-1 pr-1.5 pl-3 text-sm",
                tone === "blue"
                  ? "border-info/35 bg-info-surface text-info-foreground"
                  : "border-input bg-accent text-foreground dark:border-white/15 dark:bg-white/10",
              )}
            >
              <span>{item}</span>
              <button
                type="button"
                aria-label={`Remove ${item}`}
                onClick={() => handleRemove(item)}
                className={cn(
                  "inline-flex h-4 w-4 cursor-pointer items-center justify-center rounded-full transition-colors",
                  tone === "blue"
                    ? "text-info-foreground/75 hover:bg-info/20 hover:text-info-foreground"
                    : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
                )}
              >
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
