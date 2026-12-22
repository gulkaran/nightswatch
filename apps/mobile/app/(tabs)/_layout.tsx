import { NativeTabs } from "expo-router/native-tabs";
import { needsGmailReview } from "../../src/lib/view-models";
import { useGmailFeed, useMissionControl, useSettings } from "../../src/state/queries";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function TabsLayout() {
  const { colors } = useTheme();
  const missionControl = useMissionControl();
  const gmailEnabled = useSettings().data?.settings.connections.gmail.enabled ?? false;
  const gmail = useGmailFeed(gmailEnabled);

  const needsInputCount = missionControl.data?.needsInput.length ?? 0;
  const needsReviewCount = gmailEnabled
    ? (gmail.data?.messages.filter(needsGmailReview).length ?? 0)
    : 0;

  return (
    <NativeTabs tintColor={colors.primary} badgeBackgroundColor={colors.primary}>
      <NativeTabs.Trigger name="index" testID="tab-discover">
        <NativeTabs.Trigger.Label>Discover</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "safari", selected: "safari.fill" }} />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="applications" testID="tab-applications">
        <NativeTabs.Trigger.Label>Applications</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "tray.full", selected: "tray.full.fill" }} />
        {needsInputCount > 0 ? (
          <NativeTabs.Trigger.Badge>{String(needsInputCount)}</NativeTabs.Trigger.Badge>
        ) : null}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="gmail" testID="tab-gmail">
        <NativeTabs.Trigger.Label>Gmail</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "envelope", selected: "envelope.fill" }} />
        {needsReviewCount > 0 ? (
          <NativeTabs.Trigger.Badge>{String(needsReviewCount)}</NativeTabs.Trigger.Badge>
        ) : null}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="settings" testID="tab-settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "gearshape", selected: "gearshape.fill" }} />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
