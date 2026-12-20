import { Button } from "@/components/ui/button";
import type { SettingsController } from "./useSettingsController";

/** Autosave status line shown in the Settings modal header and on each settings page. */
export function SettingsSaveStatus({ status }: { status: SettingsController["status"] }) {
  if (status.failed) {
    return (
      <div role="alert" className="text-xs text-error-foreground">
        {status.failed.label} not saved. Check your entries.
        <Button size="sm" variant="ghost" onClick={() => status.failed?.retry()}>
          Retry
        </Button>
      </div>
    );
  }
  if (status.saving) {
    return <output className="text-xs text-muted-foreground">Saving…</output>;
  }
  if (status.error) {
    return (
      <span role="alert" className="text-xs text-error-foreground">
        Settings not saved.
      </span>
    );
  }
  if (status.message) {
    return <span className="text-xs text-success-foreground">{status.message}</span>;
  }
  return null;
}
