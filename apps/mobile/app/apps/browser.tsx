import type { ApplicationDetail, FillReport } from "@nightswatch/shared";
import { useMutation } from "@tanstack/react-query";
import { requireOptionalNativeModule } from "expo";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import * as WebBrowser from "expo-web-browser";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  NightswatchBrowserNativeView,
  type NightswatchBrowserNavigationEvent,
  type NightswatchBrowserRef,
  isNativeBrowserAvailable,
} from "../../modules/nightswatch-browser";
import { GlassSurface } from "../../src/components/GlassSurface";
import { StatusBadge, toneColors } from "../../src/components/StatusBadge";
import {
  type BrowserStatus,
  browserHost,
  describeAutofillLabel,
  describeBrowserStatus,
} from "../../src/components/application/browser-status";
import { InfoCard, LoadingCard, PillButton } from "../../src/components/primitives";
import {
  type MobileAutofillOutcome,
  type MobileAutofillProgress,
  type MobileFrameRunner,
  runBestEffortMobileAutofill,
} from "../../src/lib/browser-autofill";
import { FORM_DRIVER_BUNDLE } from "../../src/lib/form-driver-bundle.generated";
import { useSession } from "../../src/state/SessionProvider";
import { useApiClient, useApplication, useInvalidateApplication } from "../../src/state/queries";
import { useTheme } from "../../src/theme/ThemeProvider";

// Expo's requireNativeView returns a component even when the build lacks the module, so the
// module itself has to be looked up too.
const BrowserView =
  isNativeBrowserAvailable && requireOptionalNativeModule("NightswatchBrowser")
    ? NightswatchBrowserNativeView
    : null;

function openInSafari(url: string): void {
  WebBrowser.openBrowserAsync(url).catch((error: unknown) => {
    Alert.alert(
      "Couldn't open Safari",
      error instanceof Error ? error.message : "The link isn't valid.",
    );
  });
}

export default function BrowserScreen() {
  const { id, url } = useLocalSearchParams<{ id: string; url?: string }>();
  // The scheme is public, so a release build must not let a link pick the page Autofill runs on.
  const overrideUrl = __DEV__ && url ? url : null;
  return <BrowserLoader key={`${id}:${overrideUrl ?? ""}`} id={id} overrideUrl={overrideUrl} />;
}

function BrowserLoader({ id, overrideUrl }: { id: string; overrideUrl: string | null }) {
  const router = useRouter();
  const query = useApplication(id);

  const close = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace({ pathname: "/apps/[id]", params: { id } });
    }
  };

  if (query.data) {
    return (
      <BrowserSessionView
        detail={query.data}
        initialUrl={overrideUrl ?? query.data.jobPosting.url}
        onClose={close}
      />
    );
  }
  return (
    <BrowserFrame url={overrideUrl} onClose={close}>
      <View style={styles.message}>
        {query.error ? (
          <InfoCard
            title="Couldn't load this application"
            body={query.error.message}
            action={<PillButton label="Retry" onPress={() => void query.refetch()} />}
          />
        ) : (
          <LoadingCard />
        )}
      </View>
    </BrowserFrame>
  );
}

function BrowserSessionView({
  detail,
  initialUrl,
  onClose,
}: {
  detail: ApplicationDetail;
  initialUrl: string;
  onClose: () => void;
}) {
  const { application } = detail;
  const insets = useSafeAreaInsets();
  const requireClient = useApiClient();
  const invalidateApplication = useInvalidateApplication();
  const { reportApiError } = useSession();
  const browserRef = useRef<NightswatchBrowserRef>(null);
  const mounted = useRef(true);
  const lastReports = useRef<FillReport[]>([]);
  // The view reloads when its `url` prop changes, so a refetched posting must not change it.
  const [startUrl] = useState(initialUrl);
  const [nav, setNav] = useState<NightswatchBrowserNavigationEvent>({
    url: startUrl,
    title: "",
    loading: true,
    canGoBack: false,
    canGoForward: false,
  });
  const [progress, setProgress] = useState<MobileAutofillProgress | null>(null);
  const [outcome, setOutcome] = useState<MobileAutofillOutcome | null>(null);
  const [autofillError, setAutofillError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const currentUrl = nav.url || startUrl;
  const latestUrl = useRef(currentUrl);
  latestUrl.current = currentUrl;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const mark = useMutation({
    mutationFn: () =>
      requireClient().markBrowserSubmitted(application.id, lastReports.current, latestUrl.current),
    onSuccess: () => {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      invalidateApplication(application.id);
    },
    onError: (error) => {
      reportApiError(error);
      if (mounted.current) {
        Alert.alert("Couldn't mark it submitted", error.message);
      }
    },
  });
  const submitted = mark.isSuccess || application.submittedAt !== null;

  const autofill = async () => {
    const runner: MobileFrameRunner = {
      runInFrames: (body, argsJson, includeCrossOrigin) => {
        const browser = browserRef.current;
        return browser
          ? browser.runInFrames(body, argsJson, includeCrossOrigin)
          : Promise.reject(new Error("The browser closed"));
      },
    };
    setAutofillError(null);
    setOutcome(null);
    setProgress({ phase: "autofilling", filledCount: 0, totalCount: 0, pendingDraftCount: 0 });
    try {
      const result = await runBestEffortMobileAutofill({
        client: requireClient(),
        runner,
        applicationId: application.id,
        onProgress: (next) => {
          if (mounted.current) {
            setProgress(next);
          }
        },
      });
      if (!mounted.current) {
        return;
      }
      // A confirmation page has no form, so keep the reports from the page that did.
      if (result.reports.length > 0) {
        lastReports.current = result.reports;
      }
      setOutcome(result);
      const complete = result.confirmed || (result.totalCount > 0 && !result.blocker);
      void Haptics.notificationAsync(
        complete
          ? Haptics.NotificationFeedbackType.Success
          : Haptics.NotificationFeedbackType.Warning,
      ).catch(() => {});
      if (result.confirmed) {
        mark.mutate();
      }
    } catch (error) {
      if (!mounted.current) {
        return;
      }
      reportApiError(error);
      setAutofillError(error instanceof Error ? error.message : "Autofill stopped");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    } finally {
      if (mounted.current) {
        setProgress(null);
      }
    }
  };

  const handleNavigation = (event: { nativeEvent: NightswatchBrowserNavigationEvent }) => {
    setNav(event.nativeEvent);
    if (event.nativeEvent.loading) {
      // The last fill described the page being left.
      setLoadError(null);
      setAutofillError(null);
      setOutcome(null);
    }
  };

  const drive = (run: (browser: NightswatchBrowserRef) => Promise<void>) => {
    if (browserRef.current) {
      run(browserRef.current).catch(() => {});
    }
  };

  if (!BrowserView) {
    return (
      <BrowserFrame url={currentUrl} onClose={onClose}>
        <View style={styles.message}>
          <InfoCard
            title="In-app browser isn't in this build"
            body="Open the posting in Safari, or finish later on your Mac."
            action={
              <View style={styles.fallbackActions}>
                <PillButton
                  variant="primary"
                  label="Open in Safari"
                  onPress={() => openInSafari(currentUrl)}
                />
                <PillButton label="Back to Nightswatch" onPress={onClose} />
              </View>
            }
          />
        </View>
      </BrowserFrame>
    );
  }

  const status = describeBrowserStatus({ progress, outcome, autofillError, loadError, submitted });
  const filling = progress !== null;

  return (
    <BrowserFrame url={currentUrl} onClose={onClose}>
      {status ? <StatusStrip status={status} busy={filling && !submitted} /> : null}
      <BrowserView
        ref={browserRef}
        testID="ios-browser-webview"
        style={styles.flex}
        url={startUrl}
        driverScript={FORM_DRIVER_BUNDLE}
        onNavigationChange={handleNavigation}
        onLoadError={(event) => setLoadError(event.nativeEvent.message)}
      />
      {/* In the layout, not floating: a form's own Submit button often sits at the page's end. */}
      <View style={[styles.bottom, { paddingBottom: Math.max(insets.bottom, 12) }]}>
        <GlassSurface style={styles.bar}>
          <View style={styles.navigation}>
            <BarIcon
              testID="ios-browser-back"
              icon="chevron.left"
              label="Back"
              disabled={!nav.canGoBack}
              onPress={() => drive((browser) => browser.goBack())}
            />
            <BarIcon
              testID="ios-browser-forward"
              icon="chevron.right"
              label="Forward"
              disabled={!nav.canGoForward}
              onPress={() => drive((browser) => browser.goForward())}
            />
            <BarIcon
              testID="ios-browser-reload"
              icon="arrow.clockwise"
              label="Reload"
              onPress={() =>
                // A page that never loaded has nothing for WebKit to reload.
                drive((browser) => (loadError ? browser.loadUrl(currentUrl) : browser.reload()))
              }
            />
          </View>
          <BarButton
            testID="ios-browser-autofill"
            primary
            label={describeAutofillLabel({ progress, outcome })}
            busy={filling}
            disabled={submitted || mark.isPending}
            onPress={() => void autofill()}
          />
          {submitted ? (
            <View style={styles.submitted}>
              <StatusBadge label="Submitted" tone="success" testID="ios-browser-submitted" />
            </View>
          ) : (
            <BarButton
              testID="ios-browser-mark-submitted"
              label="Mark submitted"
              busy={mark.isPending}
              disabled={filling || detail.readOnly}
              onPress={() => mark.mutate()}
            />
          )}
        </GlassSurface>
      </View>
    </BrowserFrame>
  );
}

function BrowserFrame({
  url,
  onClose,
  children,
}: {
  url: string | null;
  onClose: () => void;
  children: ReactNode;
}) {
  const { colors, typography } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      testID="ios-browser-screen"
      style={[styles.flex, { backgroundColor: colors.background, paddingTop: insets.top }]}
    >
      <View style={[styles.topBar, { borderBottomColor: colors.border }]}>
        <View style={styles.topSide}>
          <Pressable
            testID="ios-browser-close"
            accessibilityRole="button"
            accessibilityLabel="Done"
            hitSlop={8}
            onPress={onClose}
            style={({ pressed }) => [styles.done, { opacity: pressed ? 0.5 : 1 }]}
          >
            <Text
              maxFontSizeMultiplier={1.3}
              style={[typography.headline, { color: colors.primary }]}
            >
              Done
            </Text>
          </Pressable>
        </View>
        <View style={styles.topCenter}>
          <Text
            testID="ios-browser-host"
            numberOfLines={1}
            style={[typography.subheadline, styles.host, { color: colors.foreground }]}
          >
            {url ? browserHost(url) : ""}
          </Text>
          <View>
            <StatusBadge label="Beta" tone="muted" />
          </View>
        </View>
        <View style={[styles.topSide, styles.topRight]}>
          {url ? (
            <BarIcon
              testID="ios-browser-open-safari"
              icon="safari"
              label="Open in Safari"
              onPress={() => openInSafari(url)}
            />
          ) : null}
        </View>
      </View>
      {children}
    </View>
  );
}

function StatusStrip({ status, busy }: { status: BrowserStatus; busy: boolean }) {
  const { colors, typography } = useTheme();
  const palette = toneColors(colors, status.tone);
  return (
    <View
      testID="ios-browser-status"
      accessibilityLiveRegion="polite"
      style={[styles.strip, { backgroundColor: palette.surface }]}
    >
      {busy ? <ActivityIndicator size="small" color={palette.text} /> : null}
      <Text numberOfLines={2} style={[typography.caption, styles.shrink, { color: palette.text }]}>
        {status.text}
      </Text>
    </View>
  );
}

function BarIcon({
  icon,
  label,
  onPress,
  disabled = false,
  testID,
}: {
  icon: SymbolViewProps["name"];
  label: string;
  onPress: () => void;
  disabled?: boolean;
  testID: string;
}) {
  const { colors } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.icon, { opacity: disabled ? 0.35 : pressed ? 0.5 : 1 }]}
    >
      <SymbolView name={icon} size={19} weight="medium" tintColor={colors.foreground} />
    </Pressable>
  );
}

/** A pill that shrinks its label, so both actions fit beside the arrows on a narrow iPhone. */
function BarButton({
  label,
  onPress,
  primary = false,
  busy = false,
  disabled = false,
  testID,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  busy?: boolean;
  disabled?: boolean;
  testID: string;
}) {
  const { colors, radii } = useTheme();
  const inactive = busy || disabled;
  const color = primary ? colors.primaryForeground : colors.foreground;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: inactive }}
      disabled={inactive}
      onPress={() => {
        void Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      style={({ pressed }) => [
        styles.button,
        {
          borderRadius: radii.pill,
          backgroundColor: primary ? colors.primary : colors.muted,
          opacity: pressed || inactive ? 0.6 : 1,
        },
      ]}
    >
      {busy ? <ActivityIndicator size="small" color={color} /> : null}
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        maxFontSizeMultiplier={1.15}
        style={[styles.buttonLabel, { color }]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  shrink: {
    flexShrink: 1,
  },
  topBar: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topSide: {
    width: 64,
    alignItems: "flex-start",
  },
  topRight: {
    alignItems: "flex-end",
  },
  topCenter: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  done: {
    height: 44,
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  host: {
    flexShrink: 1,
    fontWeight: "500",
  },
  strip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 30,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  message: {
    flex: 1,
    padding: 18,
  },
  fallbackActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  bottom: {
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  bar: {
    minHeight: 52,
    borderRadius: 26,
    paddingLeft: 4,
    paddingRight: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  navigation: {
    flexDirection: "row",
    marginRight: "auto",
  },
  icon: {
    width: 34,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  button: {
    flexShrink: 1,
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
  },
  submitted: {
    paddingHorizontal: 8,
  },
  buttonLabel: {
    flexShrink: 1,
    fontSize: 14,
    fontWeight: "600",
    letterSpacing: -0.15,
    fontVariant: ["tabular-nums"],
  },
});
