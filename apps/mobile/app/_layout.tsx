import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  DarkTheme,
  DefaultTheme,
  ThemeProvider as NavigationThemeProvider,
  Stack,
  useGlobalSearchParams,
  useRouter,
  useSegments,
} from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { ActivityIndicator, LogBox, StyleSheet, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SessionProvider, useSession } from "../src/state/SessionProvider";
import { ThemeProvider, useTheme } from "../src/theme/ThemeProvider";

// RN 0.81 Fabric emits this benign Animated native-driver warning during transitions, which
// renders a Debug LogBox toast over the bottom tab bar and browser toolbar.
LogBox.ignoreLogs(["Sending `onAnimatedValueUpdate` with no listeners registered."]);

function RootNavigator() {
  const router = useRouter();
  const segments = useSegments();
  const params = useGlobalSearchParams<{ mode?: string }>();
  const { colors, isDark, scheme } = useTheme();
  const { hydrated, activeConnection, pendingDeepLink, deepLinkError } = useSession();

  const onPairRoute = segments[0] === "pair";
  const addingServer = params.mode === "add";

  useEffect(() => {
    if (!hydrated) {
      return;
    }

    if (pendingDeepLink || deepLinkError) {
      if (!onPairRoute) {
        router.push(activeConnection ? "/pair?mode=add" : "/pair");
      }
      return;
    }

    if (!activeConnection && !onPairRoute) {
      router.replace("/pair");
      return;
    }

    if (activeConnection && onPairRoute && !addingServer) {
      router.replace("/(tabs)");
    }
  }, [
    hydrated,
    activeConnection,
    onPairRoute,
    addingServer,
    pendingDeepLink,
    deepLinkError,
    router,
  ]);

  if (!hydrated) {
    return (
      <View style={[styles.bootScreen, { backgroundColor: colors.background }]}>
        <StatusBar key={scheme} style={isDark ? "light" : "dark"} />
        <ActivityIndicator color={colors.primary} size="small" />
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <StatusBar key={scheme} style={isDark ? "light" : "dark"} />
      <NavigationThemeProvider value={isDark ? DarkTheme : DefaultTheme}>
        <Stack
          screenOptions={{
            // Native screens own the status bar, so <StatusBar> alone does not reach them.
            statusBarStyle: isDark ? "light" : "dark",
            headerTransparent: true,
            headerShadowVisible: false,
            headerTintColor: colors.foreground,
            headerBackButtonDisplayMode: "minimal",
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="apps/[id]"
            options={{
              headerShown: true,
              headerTitle: "",
              headerTransparent: true,
              headerBackButtonDisplayMode: "minimal",
            }}
          />
          <Stack.Screen
            name="apps/browser"
            options={{ headerShown: false, presentation: "fullScreenModal" }}
          />
          <Stack.Screen
            name="pair"
            options={{
              headerShown: Boolean(activeConnection && addingServer),
              headerTitle: "",
            }}
          />
        </Stack>
      </NavigationThemeProvider>
    </View>
  );
}

export default function RootLayout() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 10_000,
          },
        },
      }),
  );

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <SessionProvider>
            <RootNavigator />
          </SessionProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  bootScreen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
