import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { Settings } from "lucide-react";
import { DesktopUpdateButton } from "./DesktopUpdateButton";

/** Bottom dock: the Settings modal and any pending desktop update. Stacks when collapsed. */
export function SidebarDock({
  collapsed,
  onOpenSettings,
}: {
  collapsed: boolean;
  onOpenSettings: () => void;
}) {
  return (
    <div className={cn("flex gap-1 p-2", collapsed ? "flex-col items-center" : "items-center")}>
      {collapsed ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Settings"
          title="Settings"
          onClick={onOpenSettings}
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
        </Button>
      ) : (
        <Button
          variant="ghost"
          size="sm"
          onClick={onOpenSettings}
          className="text-sidebar-muted-foreground hover:text-sidebar-foreground"
        >
          <Settings className="h-4 w-4" aria-hidden="true" />
          Settings
        </Button>
      )}
      <DesktopUpdateButton collapsed={collapsed} />
    </div>
  );
}
