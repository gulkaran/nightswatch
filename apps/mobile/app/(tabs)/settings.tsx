import {
  type DaemonState,
  MOBILE_API_VERSION,
  type ThemePreference,
  type UpdateAppSettingsRequest,
} from "@nightswatch/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useEffect } from "react";
import {
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { GlassPillButton } from "../../src/components/GlassSurface";
import { SseStatusPill, TabHeader } from "../../src/components/TabHeader";
import { mobileQueryKeys } from "../../src/lib/query-keys";
import { useSession } from "../../src/state/SessionProvider";
import { useTheme } from "../../src/theme/ThemeProvider";

const APPEARANCE_OPTIONS: ReadonlyArray<{ value: ThemePreference; label: string }> = [
  { value: "system", label: "System" },
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
];

export default function SettingsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { colors, radii, typography, preference, setPreference } = useTheme();
  const {
    client,
    activeConnection,
    connections,
    sseState,
    selectServer,
    disconnect,
    reportApiError,
  } = useSession();

  const settingsQuery = useQuery({
    queryKey: mobileQueryKeys.settings,
    queryFn: () => {
      if (!client) {
        throw new Error("Not connected");
      }
      return client.getSettings();
    },
    enabled: Boolean(client),
  });

  const healthQuery = useQuery({
    queryKey: mobileQueryKeys.health,
    queryFn: () => {
      if (!client) {
        throw new Error("Not connected");
      }
      return client.getHealth();
    },
    enabled: Boolean(client),
  });

  const mobileStatusQuery = useQuery({
    queryKey: mobileQueryKeys.mobileStatus,
    queryFn: () => {
      if (!client) {
        throw new Error("Not connected");
      }
      return client.getMobileStatus();
    },
    enabled: Boolean(client),
  });

  useEffect(() => {
    if (settingsQuery.error) {
      reportApiError(settingsQuery.error);
    }
  }, [settingsQuery.error, reportApiError]);

  const daemonMutation = useMutation({
    mutationFn: (daemonState: DaemonState) => {
      if (!client) {
        throw new Error("Not connected");
      }
      return client.updateDaemonState(daemonState);
    },
    onSuccess: (missionControl) => {
      queryClient.setQueryData(mobileQueryKeys.missionControl, missionControl);
      void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.settings });
      void Haptics.selectionAsync().catch(() => {});
    },
    onError: (error) => {
      reportApiError(error);
    },
  });

  const settingsMutation = useMutation({
    mutationFn: (patch: UpdateAppSettingsRequest) => {
      if (!client) {
        throw new Error("Not connected");
      }
      return client.updateSettings(patch);
    },
    onSuccess: (updatedSettings) => {
      queryClient.setQueryData(mobileQueryKeys.settings, (prev: typeof settingsQuery.data) =>
        prev ? { ...prev, settings: updatedSettings } : prev,
      );
      void Haptics.selectionAsync().catch(() => {});
    },
    onError: (error) => {
      reportApiError(error);
    },
  });

  const handleToggleDaemon = (running: boolean) => {
    daemonMutation.mutate(running ? "running" : "paused");
  };

  const handleToggleAutoPrepare = (enabled: boolean) => {
    if (!enabled) {
      settingsMutation.mutate({ autoPrepare: false });
      return;
    }
    Alert.alert(
      "Turn on Auto Prepare?",
      "Nightswatch will prepare every new finding that passes your filter without asking. Each preparation tailors a resume and drafts answers with your model providers, so it spends LLM usage on every one.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Turn on Auto Prepare",
          onPress: () => settingsMutation.mutate({ autoPrepare: true }),
        },
      ],
    );
  };

  const handleToggleAutoSubmit = (autoSubmit: boolean) => {
    settingsMutation.mutate({ autoSubmit });
  };

  const handleDisconnect = () => {
    if (!activeConnection) {
      return;
    }
    Alert.alert(
      "Disconnect from Nightswatch?",
      `This removes saved credentials for ${activeConnection.serverUrl} from this iPhone. You can pair again any time.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: () => {
            void disconnect(activeConnection.id).then(() => {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
                () => {},
              );
            });
          },
        },
      ],
    );
  };

  const isMutating = daemonMutation.isPending || settingsMutation.isPending;
  const mutationError = daemonMutation.error ?? settingsMutation.error;
  const daemonRunning = settingsQuery.data?.daemonState === "running";
  const autoPrepareEnabled = settingsQuery.data?.settings.autoPrepare ?? false;
  const autoSubmitEnabled = settingsQuery.data?.settings.autoSubmit ?? false;
  const pairedDeviceName =
    mobileStatusQuery.data?.device.deviceName ?? activeConnection?.deviceName ?? "This iPhone";
  const apiVersion = healthQuery.data?.mobileApiVersion ?? MOBILE_API_VERSION;

  const isRefreshing =
    settingsQuery.isRefetching || healthQuery.isRefetching || mobileStatusQuery.isRefetching;

  const handleRefresh = () => {
    void Promise.all([settingsQuery.refetch(), healthQuery.refetch(), mobileStatusQuery.refetch()]);
  };

  return (
    <SafeAreaView
      testID="settings-screen"
      edges={["top", "left", "right"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
          />
        }
      >
        <TabHeader title="Settings" />

        <View style={styles.section}>
          <Text style={[typography.sectionHeader, { color: colors.mutedForeground }]}>
            Connection
          </Text>
          <View
            style={[
              styles.groupCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <View style={styles.row}>
              <Text style={[typography.body, { color: colors.foreground }]}>Status</Text>
              <SseStatusPill state={sseState} testID="settings-connection-status" />
            </View>

            <View
              style={[
                styles.row,
                { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
              ]}
            >
              <Text style={[typography.body, { color: colors.foreground }]}>Server</Text>
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={[
                  typography.subheadline,
                  styles.rowValue,
                  {
                    color: colors.mutedForeground,
                    fontFamily: typography.monoFamily,
                  },
                ]}
              >
                {activeConnection?.serverUrl ?? "Not connected"}
              </Text>
            </View>

            <View
              style={[
                styles.row,
                { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
              ]}
            >
              <Text style={[typography.body, { color: colors.foreground }]}>Paired device</Text>
              <Text
                numberOfLines={1}
                style={[typography.subheadline, styles.rowValue, { color: colors.mutedForeground }]}
              >
                {pairedDeviceName}
              </Text>
            </View>

            <View
              style={[
                styles.row,
                { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
              ]}
            >
              <Text style={[typography.body, { color: colors.foreground }]}>Mobile API</Text>
              <Text
                style={[
                  typography.subheadline,
                  { color: colors.mutedForeground, fontFamily: typography.monoFamily },
                ]}
              >
                v{apiVersion}
              </Text>
            </View>

            {connections.length > 1
              ? connections
                  .filter((conn) => conn.id !== activeConnection?.id)
                  .map((conn) => (
                    <Pressable
                      key={conn.id}
                      accessibilityRole="button"
                      onPress={() => void selectServer(conn.id)}
                      style={({ pressed }) => [
                        styles.row,
                        {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: colors.border,
                          opacity: pressed ? 0.7 : 1,
                        },
                      ]}
                    >
                      <View style={styles.rowLabelBlock}>
                        <Text style={[typography.body, { color: colors.primary }]}>
                          Switch to {conn.deviceName}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            typography.caption,
                            { color: colors.mutedForeground, fontFamily: typography.monoFamily },
                          ]}
                        >
                          {conn.serverUrl}
                        </Text>
                      </View>
                      <SymbolView
                        name="arrow.left.arrow.right"
                        size={15}
                        tintColor={colors.primary}
                      />
                    </Pressable>
                  ))
              : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => router.push("/pair?mode=add")}
              style={({ pressed }) => [
                styles.row,
                {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: colors.border,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Text style={[typography.body, { color: colors.primary, fontWeight: "500" }]}>
                Switch or pair another server
              </Text>
              <SymbolView name="chevron.right" size={14} tintColor={colors.mutedForeground} />
            </Pressable>

            <Pressable
              testID="settings-disconnect-button"
              accessibilityRole="button"
              onPress={handleDisconnect}
              style={({ pressed }) => [
                styles.row,
                {
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: colors.border,
                  opacity: pressed ? 0.7 : 1,
                },
              ]}
            >
              <Text style={[typography.body, { color: colors.error, fontWeight: "500" }]}>
                Disconnect
              </Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={[typography.sectionHeader, { color: colors.mutedForeground }]}>
            Automation
          </Text>
          <View
            style={[
              styles.groupCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                borderRadius: radii.lg,
              },
            ]}
          >
            <View style={styles.row}>
              <View style={styles.rowLabelBlock}>
                <Text style={[typography.body, { color: colors.foreground }]}>Background work</Text>
                <Text style={[typography.caption, { color: colors.mutedForeground }]}>
                  Poll job boards and process queued work automatically
                </Text>
              </View>
              <Switch
                testID="settings-daemon-switch"
                value={daemonRunning}
                disabled={isMutating || !settingsQuery.data}
                onValueChange={handleToggleDaemon}
                trackColor={{ false: colors.border, true: colors.primary }}
              />
            </View>

            <View
              style={[
                styles.row,
                { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
              ]}
            >
              <View style={styles.rowLabelBlock}>
                <Text style={[typography.body, { color: colors.foreground }]}>Auto Prepare</Text>
                <Text style={[typography.caption, { color: colors.mutedForeground }]}>
                  Tailor resumes and draft answers for every new matched finding
                </Text>
              </View>
              <Switch
                testID="settings-auto-prepare-switch"
                value={autoPrepareEnabled}
                disabled={isMutating || !settingsQuery.data}
                onValueChange={handleToggleAutoPrepare}
                trackColor={{ false: colors.border, true: colors.primary }}
              />
            </View>

            <View
              style={[
                styles.row,
                { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
              ]}
            >
              <View style={styles.rowLabelBlock}>
                <Text style={[typography.body, { color: colors.foreground }]}>Auto Submit</Text>
                <Text style={[typography.caption, { color: colors.mutedForeground }]}>
                  Submit prepared applications automatically when all fields are ready
                </Text>
              </View>
              <Switch
                testID="settings-auto-submit-switch"
                value={autoSubmitEnabled}
                disabled={isMutating || !settingsQuery.data}
                onValueChange={handleToggleAutoSubmit}
                trackColor={{ false: colors.border, true: colors.primary }}
              />
            </View>
          </View>

          {mutationError ? (
            <Text style={[typography.caption, { color: colors.error }]}>
              {mutationError instanceof Error ? mutationError.message : "Failed to save change."}
            </Text>
          ) : null}
        </View>

        <View style={styles.section}>
          <Text style={[typography.sectionHeader, { color: colors.mutedForeground }]}>
            Appearance
          </Text>
          <View style={styles.appearanceRow}>
            {APPEARANCE_OPTIONS.map((option) => (
              <GlassPillButton
                key={option.value}
                label={option.label}
                selected={preference === option.value}
                onPress={() => setPreference(option.value)}
                testID={`settings-appearance-${option.value}`}
                style={styles.appearancePill}
              />
            ))}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 12,
    paddingBottom: 116,
    gap: 22,
  },
  section: {
    gap: 8,
  },
  groupCard: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 15,
    paddingVertical: 13,
    gap: 12,
  },
  rowLabelBlock: {
    flex: 1,
    gap: 2,
  },
  rowValue: {
    maxWidth: "64%",
    textAlign: "right",
  },
  appearanceRow: {
    flexDirection: "row",
    gap: 10,
  },
  appearancePill: {
    flex: 1,
  },
});
