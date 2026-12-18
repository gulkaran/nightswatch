import { cn } from "@/lib/cn";

const GRID_CELLS = [
  { id: "c0", delayMs: 0 },
  { id: "c1", delayMs: 120 },
  { id: "c2", delayMs: 240 },
  { id: "c3", delayMs: 120 },
  { id: "c4", delayMs: 240 },
  { id: "c5", delayMs: 360 },
  { id: "c6", delayMs: 240 },
  { id: "c7", delayMs: 360 },
  { id: "c8", delayMs: 480 },
] as const;

export type ThinkingState = "working" | "done" | "failed";

/** The pulsing 3x3 grid that marks an agent at work. */
export function ThinkingGridIcon({ state }: { state: ThinkingState }) {
  return (
    <span aria-hidden="true" className="grid h-3.5 w-3.5 shrink-0 grid-cols-3 gap-[2px] p-[1px]">
      {GRID_CELLS.map((cell) => (
        <span
          key={cell.id}
          className={cn(
            "rounded-[1px] transition-colors",
            state === "failed"
              ? "bg-error"
              : state === "working"
                ? "thinking-grid-cell bg-info"
                : "bg-info",
          )}
          style={state === "working" ? { animationDelay: `${cell.delayMs}ms` } : undefined}
        />
      ))}
    </span>
  );
}
