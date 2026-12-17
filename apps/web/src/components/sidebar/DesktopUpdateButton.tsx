import { Button } from "@/components/ui/button";
import { useDesktopUpdate } from "@/lib/desktop";
import type { UpdateState } from "@nightswatch/shared";
import { Download, RotateCw } from "lucide-react";

export function DesktopUpdateButton({ collapsed }: { collapsed: boolean }) {
  const update = useDesktopUpdate();
  return <UpdateAction {...update} collapsed={collapsed} />;
}

export function UpdateAction({
  collapsed,
  state,
  install,
}: { collapsed: boolean; state: UpdateState; install: () => void }) {
  if (state.kind !== "ready" && state.kind !== "downloading") return null;
  const ready = state.kind === "ready";
  const label = ready
    ? `Restart to update to ${state.version}`
    : `Downloading update ${state.percent}%`;
  const Icon = ready ? RotateCw : Download;
  return (
    <Button
      className={collapsed ? undefined : "ml-auto"}
      variant={ready ? "default" : "secondary"}
      size={collapsed ? "icon" : "sm"}
      aria-label={label}
      title={label}
      disabled={!ready}
      onClick={install}
    >
      <Icon className="size-4" aria-hidden="true" />
      {!collapsed && (ready ? "Update" : `${state.percent}%`)}
    </Button>
  );
}
