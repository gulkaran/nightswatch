import { AppSidebar } from "@/components/sidebar/AppSidebar";
import { useNightswatchEvents } from "@/lib/api";
import { Outlet } from "@tanstack/react-router";

export function AppShell() {
  // Keeps the SSE stream open so live events invalidate cached queries app-wide.
  useNightswatchEvents();

  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <AppSidebar />
      <main className="min-w-0 flex-1 overflow-x-hidden">
        <Outlet />
      </main>
    </div>
  );
}
