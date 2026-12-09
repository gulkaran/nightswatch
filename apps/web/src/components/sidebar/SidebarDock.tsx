import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { Mail, Settings } from "lucide-react";

/** Bottom icon dock. Stacks vertically when the sidebar is collapsed. */
export function SidebarDock({
  collapsed,
  onOpenSettings,
  onOpenGmail,
}: {
  collapsed: boolean;
  onOpenSettings?: () => void;
  onOpenGmail?: () => void;
}) {
  return (
    <nav
      aria-label="Sidebar actions"
      className={cn("flex gap-1 p-2", collapsed ? "flex-col items-center" : "items-center")}
    >
      <Button variant="ghost" size="icon" aria-label="Settings" onClick={onOpenSettings}>
        <Settings className="h-4 w-4" aria-hidden="true" />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Gmail" onClick={onOpenGmail}>
        <Mail className="h-4 w-4" aria-hidden="true" />
      </Button>
    </nav>
  );
}
