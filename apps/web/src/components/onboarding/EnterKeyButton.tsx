import { cn } from "@/lib/cn";
import { CornerDownLeft } from "lucide-react";

/** A return keycap for the trailing edge of a field that adds its draft on Enter. */
export function EnterKeyButton({
  label,
  disabled,
  onPress,
}: {
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      // Keeps focus in the field, so another entry can follow.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onPress}
      className={cn(
        "flex h-5 w-6 items-center justify-center rounded-[5px] border border-input bg-background shadow-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-white/[0.06]",
        disabled
          ? "text-muted-foreground"
          : "cursor-pointer text-foreground hover:border-ring hover:bg-info-surface hover:text-info-foreground",
      )}
    >
      <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
    </button>
  );
}
