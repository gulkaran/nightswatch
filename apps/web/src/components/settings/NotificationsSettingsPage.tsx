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
  [
    "applicationNeedsInput",
    "Application needs your input",
    "An application is waiting for an answer, approval or help getting past a blocker.",
  ],
  [
    "gmailInterview",
    "Interview",
    "A recruiter invites you to interview or asks for your availability.",
  ],
  ["gmailOffer", "Possible offer", "An email mentions a job offer or offer details."],
  [
    "gmailAssessment",
    "Assessment",
    "You receive a test, coding challenge or take-home assignment.",
  ],
  ["gmailRejection", "Rejection", "An employer decides to move forward with other candidates."],
  [
    "gmailNeedsReview",
    "Needs review",
    "Nightswatch needs your help matching or classifying a recruiting email.",
  ],
] as const satisfies readonly [keyof AppSettings["notifications"], string, string][];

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
    <div className="space-y-6">
      <SettingsSection
        title="iMessage alerts"
        description="Choose which application updates and Gmail messages Raven sends to your private chat."
      >
        {!paired || linq.status !== "connected" ? (
          <SettingsRow
            label={
              linq.status === "error"
                ? "Check your Linq connection"
                : "Pair your phone to receive alerts"
            }
            description={linq.error ?? "You can choose alerts now and connect Linq later."}
            className="bg-muted/30 rounded-t-xl"
          >
            <Button variant="outline" size="sm" onClick={onOpenLinq}>
              {paired ? "Open Linq" : "Set up Linq"}{" "}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </SettingsRow>
        ) : null}
        {preferences.map(([key, label, description]) => (
          <SettingsRow key={key} label={label} description={description}>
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
            <SettingsRow key={item.id} label={item.title} description={item.error ?? undefined}>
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
