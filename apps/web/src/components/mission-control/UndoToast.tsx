import { Button } from "@/components/ui/button";
import { Undo2, X } from "lucide-react";
import { useEffect } from "react";

/** How long a dismissal stays undoable from the toast. */
const UNDO_WINDOW_MS = 8_000;

/** Bottom-center toast offering to undo the last dismissal. Remount it to restart the window. */
export function UndoToast({
  message,
  undoing,
  onUndo,
  onClose,
}: {
  message: string;
  undoing: boolean;
  onUndo: () => void;
  /** Runs on the close button and when the undo window ends. Keep it stable across renders. */
  onClose: () => void;
}) {
  useEffect(() => {
    const timer = window.setTimeout(onClose, UNDO_WINDOW_MS);
    return () => window.clearTimeout(timer);
  }, [onClose]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4">
      <output className="context-glass pointer-events-auto flex max-w-xl min-w-0 items-center gap-3 rounded-xl py-2 pr-2 pl-4 text-[13px]">
        <span className="min-w-0 truncate text-foreground">{message}</span>
        <Button variant="secondary" size="sm" disabled={undoing} onClick={onUndo}>
          <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
          Undo
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </output>
    </div>
  );
}
