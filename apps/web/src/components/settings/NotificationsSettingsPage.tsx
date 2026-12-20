import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { fetchNotifications, queryKeys } from "@/lib/api";
import {
  type AppSettings,
  type UpdateAppSettingsRequest,
  formatRelativeTime,
} from "@nightswatch/shared";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { SettingsRow, SettingsSection, SettingsToggle } from "./SettingsPrimitives";

const preferences = [
  ["applicationNeedsInput", "Application needs your input"],
  ["gmailInterview", "Interview"],
  ["gmailOffer", "Possible offer"],
  ["gmailAssessment", "Assessment"],
  ["gmailRejection", "Rejection"],
  ["gmailNeedsReview", "Needs review"],
] as const satisfies readonly [keyof AppSettings["notifications"], string][];

export function NotificationsSettingsPage({
  settings,
  isSaving,
  onUpdateSettings,
  onOpenLinq,
}: {
  settings: AppSettings;
  isSaving: boolean;
  onUpdateSettings: (patch: UpdateAppSettingsRequest) => void;
  onOpenLinq: () => void;
}) {
  const { linq } = settings.connections;
  const recent = useQuery({
    queryKey: queryKeys.notifications,
    queryFn: () => fetchNotifications(),
    refetchInterval: 30_000,
  });
  const paired = linq.enabled && linq.chatId && linq.pairedAt;
  return (
    <div className="space-y-8">
      <SettingsSection title="iMessage alerts">
        {!paired || linq.status !== "connected" ? (
          <SettingsRow
            label={
              linq.status === "error" ? (
                <span className="text-error-foreground">
                  {linq.error ?? "Check your Linq connection"}
                </span>
              ) : (
                "Pair your phone to receive alerts"
              )
            }
            className="rounded-lg bg-muted/50 px-3"
          >
            <Button variant="ghost" size="sm" onClick={onOpenLinq}>
              {paired ? "Open Linq" : "Set up Linq"}{" "}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </SettingsRow>
        ) : null}
        {preferences.map(([key, label]) => (
          <SettingsRow key={key} label={label}>
            <SettingsToggle
              checked={settings.notifications[key]}
              disabled={isSaving}
              ariaLabel={label}
              onChange={(enabled) => onUpdateSettings({ notifications: { [key]: enabled } })}
            />
          </SettingsRow>
        ))}
      </SettingsSection>
      {recent.data?.notifications.length ? (
        <SettingsSection title="Recent notifications">
          {recent.data.notifications.slice(0, 5).map((item) => (
            <SettingsRow
              key={item.id}
              label={
                <span title={item.error ?? undefined} className="block truncate">
                  {item.title}
                </span>
              }
            >
              <time dateTime={item.createdAt} className="text-xs text-muted-foreground">
                {formatRelativeTime(item.createdAt)}
              </time>
              <Badge
                variant={
                  item.status === "failed"
                    ? "missing"
                    : item.status === "sent"
                      ? "matched"
                      : "secondary"
                }
              >
                {item.status}
              </Badge>
            </SettingsRow>
          ))}
        </SettingsSection>
      ) : recent.isError ? (
        <p className="text-xs text-error-foreground" role="alert">
          Couldn’t load recent notifications.
        </p>
      ) : null}
    </div>
  );
}
