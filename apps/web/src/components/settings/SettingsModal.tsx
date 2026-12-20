import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/cn";
import { useNavigate } from "@tanstack/react-router";
import { Bell, type LucideIcon, Palette, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useState } from "react";
import { AppearanceSettingsPage, GeneralSettingsPage } from "./GeneralAppearancePages";
import { NotificationsSettingsPage } from "./NotificationsSettingsPage";
import { SettingsSaveStatus } from "./SettingsSaveStatus";
import { LINQ_CONNECTION_HASH, SETTINGS_PAGE_PATHS } from "./settingsPages";
import { useSettingsController } from "./useSettingsController";

type SettingsTabId = "general" | "appearance" | "notifications";

const NAV_ITEMS: readonly { id: SettingsTabId; label: string; icon: LucideIcon }[] = [
  { id: "general", label: "General", icon: SlidersHorizontal },
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "notifications", label: "Notifications", icon: Bell },
];

export function SettingsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<SettingsTabId>("general");
  const controller = useSettingsController(open);
  const { settingsQuery, data, appSettingsMutation, daemonMutation } = controller;

  useEffect(() => {
    if (open) setActiveTab("general");
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 dark:bg-black/70"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <dialog
        open
        aria-modal="true"
        aria-label="Settings"
        className="dialog-glass static m-0 flex h-[min(760px,86vh)] w-[min(980px,94vw)] max-w-none overflow-hidden rounded-2xl border border-border p-0 text-foreground"
      >
        <aside className="flex w-[228px] shrink-0 flex-col border-r border-border bg-muted/70 dark:bg-card/65">
          <nav aria-label="Settings sections" className="flex-1 space-y-0.5 overflow-y-auto p-2">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const selected = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={selected ? "page" : undefined}
                  onClick={() => setActiveTab(item.id)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors",
                    selected
                      ? "bg-accent font-medium text-foreground"
                      : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
                  )}
                >
                  <Icon
                    className={cn(
                      "h-4 w-4 shrink-0",
                      selected ? "text-foreground" : "text-icon-muted",
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-6">
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-muted-foreground">Settings</span>
              <span className="text-muted-foreground/50" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-foreground">{activeNav?.label ?? "General"}</span>
            </div>

            <div className="flex items-center gap-3">
              <SettingsSaveStatus status={controller.status} />
              <Button variant="ghost" size="icon-sm" aria-label="Close settings" onClick={onClose}>
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </header>

          <div key={activeTab} className="flex-1 overflow-y-auto px-6 py-6">
            {settingsQuery.isPending || !data ? (
              <div className="space-y-4">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-28 w-full rounded-xl" />
                <Skeleton className="h-28 w-full rounded-xl" />
              </div>
            ) : settingsQuery.isError ? (
              <div className="rounded-xl border border-error/30 bg-error-surface p-4 text-xs text-error-foreground">
                Failed to load settings: {settingsQuery.error.message}
              </div>
            ) : (
              <div className="relative mx-auto max-w-2xl">
                {activeTab === "general" ? (
                  <GeneralSettingsPage
                    settings={data.settings}
                    daemonState={data.daemonState}
                    isSaving={appSettingsMutation.isPending || daemonMutation.isPending}
                    onUpdateSettings={(patch) => appSettingsMutation.mutate(patch)}
                    onUpdateDaemonState={(daemonState) => daemonMutation.mutate(daemonState)}
                  />
                ) : null}

                {activeTab === "appearance" ? (
                  <AppearanceSettingsPage
                    settings={data.settings}
                    onUpdateSettings={(patch) => appSettingsMutation.mutate(patch)}
                  />
                ) : null}

                {activeTab === "notifications" ? (
                  <NotificationsSettingsPage
                    onOpenLinq={() => {
                      onClose();
                      void navigate({
                        to: SETTINGS_PAGE_PATHS.connections,
                        hash: LINQ_CONNECTION_HASH,
                      });
                    }}
                    settings={data.settings}
                    isSaving={appSettingsMutation.isPending}
                    onUpdateSettings={(patch) => appSettingsMutation.mutate(patch)}
                  />
                ) : null}
              </div>
            )}
          </div>
        </div>
      </dialog>
    </div>
  );
}
