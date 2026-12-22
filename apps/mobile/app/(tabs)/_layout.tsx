import { useQuery } from "@tanstack/react-query";
import { NativeTabs } from "expo-router/native-tabs";
import { mobileQueryKeys } from "../../src/lib/query-keys";
import { useSession } from "../../src/state/SessionProvider";
import { useTheme } from "../../src/theme/ThemeProvider";

export default function TabsLayout() {
  const { client, activeConnection } = useSession();
  const { colors } = useTheme();

  const missionControlQuery = useQuery({
    queryKey: mobileQueryKeys.missionControl,
    queryFn: () => {
      if (!client) {
        throw new Error("Not connected");
      }
      return client.getMissionControl();
    },
    enabled: Boolean(client && activeConnection),
  });

  const needsInputCount = missionControlQuery.data?.needsInput.length ?? 0;

  return (
    <NativeTabs tintColor={colors.primary} badgeBackgroundColor={colors.primary}>
      <NativeTabs.Trigger name="index" testID="tab-discover">
        <NativeTabs.Trigger.Label>Discover</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "safari", selected: "safari.fill" }} />
        {needsInputCount > 0 ? (
          <NativeTabs.Trigger.Badge>{String(needsInputCount)}</NativeTabs.Trigger.Badge>
        ) : null}
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="applications" testID="tab-applications">
        <NativeTabs.Trigger.Label>Applications</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "tray.full", selected: "tray.full.fill" }} />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="gmail" testID="tab-gmail">
        <NativeTabs.Trigger.Label>Gmail</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "envelope", selected: "envelope.fill" }} />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="settings" testID="tab-settings">
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: "gearshape", selected: "gearshape.fill" }} />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
