import { parseMobilePairingUrl } from "@nightswatch/shared";
import { type BarcodeScanningResult, CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import * as Haptics from "expo-haptics";
import * as Linking from "expo-linking";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView } from "expo-symbols";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { GlassPillButton, GlassSurface } from "../src/components/GlassSurface";
import { getDefaultDeviceName, useSession } from "../src/state/SessionProvider";
import { useTheme } from "../src/theme/ThemeProvider";

type PairMode = "manual" | "qr";

export default function PairScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ mode?: string; url?: string; code?: string }>();
  const { colors, radii, typography } = useTheme();
  const {
    connections,
    activeConnection,
    pendingDeepLink,
    isPairingFromDeepLink,
    deepLinkError,
    pair,
    selectServer,
    clearDeepLinkError,
  } = useSession();

  const isPhysicalDevice = Device.isDevice;
  const [mode, setMode] = useState<PairMode>(isPhysicalDevice ? "qr" : "manual");
  const [serverUrl, setServerUrl] = useState(() => pendingDeepLink?.engineUrl ?? params.url ?? "");
  const [code, setCode] = useState(() => pendingDeepLink?.code ?? params.code ?? "");
  const [deviceName, setDeviceName] = useState(() => getDefaultDeviceName());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const scanLockRef = useRef(false);

  useEffect(() => {
    const incomingUrl = pendingDeepLink?.engineUrl ?? params.url;
    const incomingCode = pendingDeepLink?.code ?? params.code;
    if (incomingUrl) {
      setServerUrl(incomingUrl);
    }
    if (incomingCode) {
      setCode(incomingCode);
    }
    if (incomingUrl || incomingCode || deepLinkError) {
      setMode("manual");
    }
  }, [pendingDeepLink, params.url, params.code, deepLinkError]);

  const displayedError = error ?? deepLinkError;
  const isBusy = submitting || isPairingFromDeepLink;

  const submitPairing = useCallback(
    async (targetUrl: string, targetCode: string) => {
      setError(null);
      clearDeepLinkError();
      setSubmitting(true);
      try {
        await pair({
          serverUrl: targetUrl,
          code: targetCode,
          deviceName,
        });
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        router.replace("/(tabs)");
      } catch (err: unknown) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
        setError(err instanceof Error ? err.message : "Unable to pair with Nightswatch server.");
        scanLockRef.current = false;
      } finally {
        setSubmitting(false);
      }
    },
    [clearDeepLinkError, deviceName, pair, router],
  );

  const handleManualSubmit = () => {
    if (isBusy) {
      return;
    }
    void submitPairing(serverUrl, code);
  };

  const handleBarcodeScanned = (result: BarcodeScanningResult) => {
    if (scanLockRef.current || isBusy) {
      return;
    }
    const parsed = parseMobilePairingUrl(result.data);
    if (!parsed) {
      setError("That QR code isn't a Nightswatch pairing code.");
      return;
    }
    scanLockRef.current = true;
    setServerUrl(parsed.engineUrl);
    setCode(parsed.code);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    void submitPairing(parsed.engineUrl, parsed.code);
  };

  const handleSwitchServer = async (id: string) => {
    await selectServer(id);
    router.replace("/(tabs)");
  };

  return (
    <SafeAreaView
      testID="pair-screen"
      edges={["top", "left", "right"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            activeConnection && params.mode === "add" ? styles.scrollContentWithBack : null,
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentInsetAdjustmentBehavior="automatic"
        >
          <View style={styles.hero}>
            <View
              style={[
                styles.brandBadge,
                {
                  backgroundColor: colors.primarySurface,
                  borderColor: colors.border,
                  borderRadius: radii.lg,
                },
              ]}
            >
              <SymbolView name="moon.stars.fill" size={26} tintColor={colors.primary} />
            </View>
            <Text style={[typography.largeTitle, { color: colors.foreground }]}>Nightswatch</Text>
            <Text style={[typography.body, { color: colors.mutedForeground }]}>
              Connect to your Nightswatch server
            </Text>
          </View>

          <View style={styles.modeRow}>
            <GlassPillButton
              label="Enter Code"
              selected={mode === "manual"}
              onPress={() => {
                setMode("manual");
                scanLockRef.current = false;
              }}
              testID="pair-mode-manual"
              style={styles.modePill}
            />
            <GlassPillButton
              label="Scan QR"
              selected={mode === "qr"}
              onPress={() => {
                setMode("qr");
                setError(null);
                clearDeepLinkError();
                scanLockRef.current = false;
              }}
              testID="pair-mode-qr"
              style={styles.modePill}
            />
          </View>

          {displayedError ? (
            <View
              testID="pair-error"
              accessibilityRole="alert"
              style={[
                styles.errorBanner,
                {
                  backgroundColor: colors.errorSurface,
                  borderColor: colors.error,
                  borderRadius: radii.lg,
                },
              ]}
            >
              <SymbolView name="exclamationmark.circle.fill" size={16} tintColor={colors.error} />
              <Text style={[styles.errorText, { color: colors.error }]}>{displayedError}</Text>
            </View>
          ) : null}

          {mode === "manual" ? (
            <GlassSurface
              style={[
                styles.card,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  borderRadius: radii.xl,
                },
              ]}
            >
              <View style={styles.fieldGroup}>
                <Text style={[typography.caption, { color: colors.mutedForeground }]}>
                  Server Address
                </Text>
                <TextInput
                  testID="pair-url-input"
                  value={serverUrl}
                  onChangeText={(value) => {
                    setServerUrl(value);
                    if (error) setError(null);
                  }}
                  placeholder="https://mac.tailnet.ts.net or http://127.0.0.1:3000"
                  placeholderTextColor={colors.secondaryLabel}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="url"
                  keyboardType="url"
                  returnKeyType="next"
                  editable={!isBusy}
                  style={[
                    styles.input,
                    {
                      color: colors.foreground,
                      backgroundColor: colors.inputBackground,
                      borderColor: colors.inputBorder,
                      borderRadius: radii.md,
                    },
                  ]}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[typography.caption, { color: colors.mutedForeground }]}>
                  Pairing Code
                </Text>
                <TextInput
                  testID="pair-code-input"
                  value={code}
                  onChangeText={(value) => {
                    setCode(value);
                    if (error) setError(null);
                  }}
                  placeholder="XXXX-XXXX"
                  placeholderTextColor={colors.secondaryLabel}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  returnKeyType="go"
                  onSubmitEditing={handleManualSubmit}
                  editable={!isBusy}
                  style={[
                    styles.input,
                    styles.codeInput,
                    {
                      color: colors.foreground,
                      backgroundColor: colors.inputBackground,
                      borderColor: colors.inputBorder,
                      borderRadius: radii.md,
                      fontFamily: typography.monoFamily,
                    },
                  ]}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[typography.caption, { color: colors.mutedForeground }]}>
                  Device Name
                </Text>
                <TextInput
                  testID="pair-device-input"
                  value={deviceName}
                  onChangeText={setDeviceName}
                  placeholder="iPhone"
                  placeholderTextColor={colors.secondaryLabel}
                  autoCorrect={false}
                  returnKeyType="done"
                  onSubmitEditing={handleManualSubmit}
                  editable={!isBusy}
                  style={[
                    styles.input,
                    {
                      color: colors.foreground,
                      backgroundColor: colors.inputBackground,
                      borderColor: colors.inputBorder,
                      borderRadius: radii.md,
                    },
                  ]}
                />
              </View>

              <Pressable
                testID="pair-submit-button"
                accessibilityRole="button"
                disabled={isBusy}
                onPress={handleManualSubmit}
                style={({ pressed }) => [
                  styles.submitButton,
                  {
                    backgroundColor: colors.primary,
                    borderRadius: radii.md,
                    opacity: isBusy ? 0.7 : pressed ? 0.9 : 1,
                  },
                ]}
              >
                {isBusy ? (
                  <ActivityIndicator color={colors.primaryForeground} size="small" />
                ) : (
                  <Text style={[styles.submitLabel, { color: colors.primaryForeground }]}>
                    Pair device
                  </Text>
                )}
              </Pressable>

              <Text
                style={[typography.caption, styles.helperNote, { color: colors.secondaryLabel }]}
              >
                Generate a one-time pairing code in Nightswatch under Automation → Connections → iOS
                app.
              </Text>
            </GlassSurface>
          ) : (
            <GlassSurface
              style={[
                styles.card,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  borderRadius: radii.xl,
                },
              ]}
            >
              {!isPhysicalDevice ? (
                <View style={styles.cameraFallback}>
                  <SymbolView name="camera.fill" size={28} tintColor={colors.mutedForeground} />
                  <Text style={[typography.headline, { color: colors.foreground }]}>
                    Camera unavailable on Simulator
                  </Text>
                  <Text
                    style={[
                      typography.subheadline,
                      styles.centeredText,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    QR scanning requires a physical iPhone camera. Switch to Enter Code or open a
                    nightswatch://pair link.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setMode("manual")}
                    style={[
                      styles.secondaryButton,
                      {
                        backgroundColor: colors.primary,
                        borderRadius: radii.md,
                      },
                    ]}
                  >
                    <Text style={[styles.submitLabel, { color: colors.primaryForeground }]}>
                      Enter Code instead
                    </Text>
                  </Pressable>
                </View>
              ) : !cameraPermission?.granted ? (
                <View style={styles.cameraFallback}>
                  <SymbolView name="qrcode.viewfinder" size={30} tintColor={colors.primary} />
                  <Text style={[typography.headline, { color: colors.foreground }]}>
                    Allow camera access
                  </Text>
                  <Text
                    style={[
                      typography.subheadline,
                      styles.centeredText,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    Point your iPhone at the QR code shown in Nightswatch Automation → Connections
                    to pair automatically.
                  </Text>
                  {cameraPermission && !cameraPermission.canAskAgain ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void Linking.openSettings()}
                      style={[
                        styles.secondaryButton,
                        { backgroundColor: colors.primary, borderRadius: radii.md },
                      ]}
                    >
                      <Text style={[styles.submitLabel, { color: colors.primaryForeground }]}>
                        Open iOS Settings
                      </Text>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void requestCameraPermission()}
                      style={[
                        styles.secondaryButton,
                        { backgroundColor: colors.primary, borderRadius: radii.md },
                      ]}
                    >
                      <Text style={[styles.submitLabel, { color: colors.primaryForeground }]}>
                        Enable Camera
                      </Text>
                    </Pressable>
                  )}
                </View>
              ) : (
                <View style={styles.scannerWrapper}>
                  <View style={[styles.cameraFrame, { borderRadius: radii.lg }]}>
                    <CameraView
                      style={StyleSheet.absoluteFill}
                      facing="back"
                      barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                      onBarcodeScanned={isBusy ? undefined : handleBarcodeScanned}
                    />
                    <View pointerEvents="none" style={styles.reticleOverlay}>
                      <View
                        style={[
                          styles.reticleBox,
                          { borderColor: colors.primary, borderRadius: radii.lg },
                        ]}
                      />
                    </View>
                    {isBusy ? (
                      <View style={styles.scannerBusyOverlay}>
                        <ActivityIndicator color="#ffffff" size="large" />
                        <Text style={styles.scannerBusyText}>Pairing device…</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text
                    style={[
                      typography.caption,
                      styles.centeredText,
                      { color: colors.mutedForeground },
                    ]}
                  >
                    Scan the QR code in Nightswatch Automation → Connections → iOS app.
                  </Text>
                </View>
              )}
            </GlassSurface>
          )}

          {connections.length > 0 ? (
            <View style={styles.savedSection}>
              <Text style={[typography.sectionHeader, { color: colors.mutedForeground }]}>
                Saved servers
              </Text>
              <View
                style={[
                  styles.savedList,
                  {
                    backgroundColor: colors.card,
                    borderColor: colors.border,
                    borderRadius: radii.lg,
                  },
                ]}
              >
                {connections.map((conn, index) => {
                  const isActive = conn.id === activeConnection?.id;
                  return (
                    <Pressable
                      key={conn.id}
                      accessibilityRole="button"
                      onPress={() => void handleSwitchServer(conn.id)}
                      style={[
                        styles.savedRow,
                        index > 0
                          ? {
                              borderTopWidth: StyleSheet.hairlineWidth,
                              borderTopColor: colors.border,
                            }
                          : null,
                      ]}
                    >
                      <View style={styles.savedRowMeta}>
                        <Text
                          numberOfLines={1}
                          style={[
                            typography.body,
                            {
                              color: colors.foreground,
                              fontFamily: typography.monoFamily,
                              fontSize: 13,
                            },
                          ]}
                        >
                          {conn.serverUrl}
                        </Text>
                        <Text style={[typography.caption, { color: colors.mutedForeground }]}>
                          {conn.deviceName}
                        </Text>
                      </View>
                      <Text
                        style={[
                          typography.caption,
                          {
                            color: isActive ? colors.success : colors.primary,
                            fontWeight: "600",
                          },
                        ]}
                      >
                        {isActive ? "Active" : "Switch"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 40,
    gap: 18,
  },
  scrollContentWithBack: {
    paddingTop: 56,
  },
  hero: {
    gap: 6,
  },
  brandBadge: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
  },
  modeRow: {
    flexDirection: "row",
    gap: 10,
  },
  modePill: {
    flex: 1,
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },
  card: {
    padding: 18,
    gap: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  fieldGroup: {
    gap: 6,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 13,
    paddingVertical: 12,
    fontSize: 15,
  },
  codeInput: {
    fontSize: 18,
    letterSpacing: 2.5,
    fontWeight: "600",
  },
  submitButton: {
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  submitLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
  helperNote: {
    lineHeight: 17,
  },
  cameraFallback: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 24,
    paddingHorizontal: 12,
    gap: 10,
  },
  centeredText: {
    textAlign: "center",
  },
  secondaryButton: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    marginTop: 6,
  },
  scannerWrapper: {
    gap: 12,
  },
  cameraFrame: {
    height: 290,
    overflow: "hidden",
    backgroundColor: "#000000",
    position: "relative",
  },
  reticleOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  reticleBox: {
    width: 196,
    height: 196,
    borderWidth: 2,
    backgroundColor: "transparent",
  },
  scannerBusyOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0, 0, 0, 0.6)",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  scannerBusyText: {
    color: "#ffffff",
    fontSize: 14,
    fontWeight: "600",
  },
  savedSection: {
    gap: 8,
    marginTop: 6,
  },
  savedList: {
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  savedRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 12,
  },
  savedRowMeta: {
    flex: 1,
    gap: 2,
  },
});
