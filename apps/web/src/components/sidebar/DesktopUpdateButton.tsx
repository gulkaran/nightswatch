import { Button } from "@/components/ui/button";
import { useDesktopUpdate } from "@/lib/desktop";
import type { UpdateState } from "@nightswatch/shared";
import { Download, RotateCw } from "lucide-react";
import { SidebarTooltip } from "./SidebarNav";

export function DesktopUpdateButton({ collapsed }: { collapsed: boolean }) {
  const update = useDesktopUpdate();
  return <UpdateAction {...update} collapsed={collapsed} />;
}

export function UpdateAction({
  collapsed,
  state,
  onUpdate,
}: { collapsed: boolean; state: UpdateState; onUpdate: () => void }) {
  if (state.kind !== "available" && state.kind !== "ready" && state.kind !== "downloading")
    return null;
  const ready = state.kind === "ready";
  const downloading = state.kind === "downloading";
  const label =
    state.kind === "available"
      ? `Download Nightswatch ${state.version} from GitHub`
      : ready
        ? `Restart to update to ${state.version}`
        : `Downloading update ${state.percent}%`;
  const Icon = ready ? RotateCw : Download;
  return (
    <SidebarTooltip label={label} side={collapsed ? "right" : "top"}>
      <Button
        className={collapsed ? undefined : "ml-auto"}
        variant={downloading ? "secondary" : "default"}
        size={collapsed ? "icon" : "sm"}
        aria-label={label}
        disabled={downloading}
        onClick={onUpdate}
      >
        <Icon className="size-4" aria-hidden="true" />
        {!collapsed && (downloading ? `${state.percent}%` : ready ? "Update" : "Download")}
      </Button>
    </SidebarTooltip>
  );
}
