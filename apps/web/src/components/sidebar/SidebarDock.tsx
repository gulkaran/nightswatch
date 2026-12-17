import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { ChartNoAxesColumn, Mail, Settings } from "lucide-react";
import { DesktopUpdateButton } from "./DesktopUpdateButton";

/** Bottom icon dock. Stacks vertically when the sidebar is collapsed. */
export function SidebarDock({
  collapsed,
  onOpenSettings,
  onOpenGmail,
  gmailActive,
  onOpenUsage,
  usageActive,
}: {
  collapsed: boolean;
  onOpenSettings?: () => void;
  onOpenGmail: () => void;
  gmailActive: boolean;
  onOpenUsage: () => void;
  usageActive: boolean;
}) {
  return (
    <nav
      aria-label="Sidebar actions"
      className={cn("flex gap-1 p-2", collapsed ? "flex-col items-center" : "items-center")}
    >
      <Button variant="ghost" size="icon" aria-label="Settings" onClick={onOpenSettings}>
        <Settings className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Gmail"
        title="Gmail"
        aria-current={gmailActive ? "page" : undefined}
        onClick={onOpenGmail}
      >
        <Mail className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Usage"
        title="Usage"
        aria-current={usageActive ? "page" : undefined}
        onClick={onOpenUsage}
      >
        <ChartNoAxesColumn className="h-4 w-4" aria-hidden="true" />
      </Button>
      <DesktopUpdateButton collapsed={collapsed} />
    </nav>
  );
}
