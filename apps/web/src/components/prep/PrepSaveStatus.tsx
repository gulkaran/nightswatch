import { Button } from "@/components/ui/button";
import type { PrepPageSaver } from "./usePrepPageSaver";

export function PrepSaveStatus({ saver }: { saver: PrepPageSaver }) {
  if (saver.status === "idle") return null;
  if (saver.status === "failed") {
    return (
      <span
        role="alert"
        title={saver.error ?? undefined}
        className="flex items-center text-xs text-error-foreground"
      >
        Not saved
        <Button size="sm" variant="ghost" onClick={() => void saver.flush()}>
          Retry
        </Button>
      </span>
    );
  }
  return (
    <output className="text-xs text-muted-foreground">
      {saver.status === "saving" ? "Saving..." : "Saved"}
    </output>
  );
}
