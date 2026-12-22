import { normalizeMobileServerOrigin, parseMobilePairingUrl } from "@nightswatch/shared";
import { useQueryClient } from "@tanstack/react-query";
import * as Device from "expo-device";
import * as Linking from "expo-linking";
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AppState, type AppStateStatus } from "react-native";
import { MobileApiClient, MobileApiError, checkServerHealth, pairMobileServer } from "../lib/api";
import {
  type ConnectionStoreState,
  EMPTY_CONNECTION_STATE,
  KeychainConnectionStore,
  type SavedConnection,
  getActiveConnection,
} from "../lib/connection";
import { expoSecureStorage, expoStreamingFetch } from "../lib/expo-adapters";
import { mobileQueryKeys } from "../lib/query-keys";
import {
  type SseConnectionState,
  connectNightswatchEvents,
  createInvalidationCoalescer,
  queryKeysForSseEvent,
} from "../lib/sse";

export interface AuthIssue {
  kind: "unauthorized" | "version_mismatch";
  message: string;
}

export interface PendingPairingLink {
  engineUrl: string;
  code: string;
}

export interface PairServerInput {
  serverUrl: string;
  code: string;
  deviceName?: string;
}

export interface SessionContextValue {
  hydrated: boolean;
  connections: SavedConnection[];
  activeConnection: SavedConnection | null;
  client: MobileApiClient | null;
  sseState: SseConnectionState;
  authIssue: AuthIssue | null;
  pendingDeepLink: PendingPairingLink | null;
  isPairingFromDeepLink: boolean;
  deepLinkError: string | null;
  pair: (input: PairServerInput) => Promise<SavedConnection>;
  selectServer: (id: string) => Promise<void>;
  disconnect: (id?: string) => Promise<void>;
  reportApiError: (error: unknown) => void;
  clearAuthIssue: () => void;
  clearDeepLinkError: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function getDefaultDeviceName(): string {
  const raw = Device.deviceName?.trim() || Device.modelName?.trim();
  return raw && raw.length > 0 ? raw.slice(0, 80) : "iPhone";
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const storeRef = useRef<KeychainConnectionStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = new KeychainConnectionStore(expoSecureStorage);
  }

  const [hydrated, setHydrated] = useState(false);
  const [storeState, setStoreState] = useState<ConnectionStoreState>(EMPTY_CONNECTION_STATE);
  const [appState, setAppState] = useState<AppStateStatus>(() =>
    AppState.currentState === "background" || AppState.currentState === "inactive"
      ? AppState.currentState
      : "active",
  );
  const [sseState, setSseState] = useState<SseConnectionState>("offline");
  const [authIssue, setAuthIssue] = useState<AuthIssue | null>(null);
  const [pendingDeepLink, setPendingDeepLink] = useState<PendingPairingLink | null>(null);
  const [isPairingFromDeepLink, setIsPairingFromDeepLink] = useState(false);
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);

  const linkingUrl = Linking.useLinkingURL();
  const lastHandledLinkRef = useRef<string | null>(null);
  const wasBackgroundRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    void storeRef.current
      ?.load()
      .then((loaded) => {
        if (!mounted) {
          return;
        }
        setStoreState(loaded);
        setHydrated(true);
      })
      .catch(() => {
        if (mounted) {
          setStoreState(EMPTY_CONNECTION_STATE);
          setHydrated(true);
        }
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (nextState) => {
      if (nextState === "background" || nextState === "inactive") {
        wasBackgroundRef.current = true;
      } else if (nextState === "active" && wasBackgroundRef.current) {
        wasBackgroundRef.current = false;
        void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.missionControl });
        void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.gmail });
        void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.settings });
        void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.applicationsRoot });
        void queryClient.invalidateQueries({ queryKey: mobileQueryKeys.mobileStatus });
      }
      setAppState(nextState);
    });
    return () => subscription.remove();
  }, [queryClient]);

  const activeConnection = useMemo(() => getActiveConnection(storeState), [storeState]);

  const client = useMemo(() => {
    if (!activeConnection) {
      return null;
    }
    return new MobileApiClient({
      serverUrl: activeConnection.serverUrl,
      token: activeConnection.token,
    });
  }, [activeConnection]);

  const reportApiError = useCallback((error: unknown) => {
    if (!(error instanceof MobileApiError)) {
      return;
    }
    if (error.kind === "unauthorized") {
      setAuthIssue({
        kind: "unauthorized",
        message: error.message,
      });
    } else if (error.kind === "version_mismatch") {
      setAuthIssue({
        kind: "version_mismatch",
        message: error.message,
      });
    }
  }, []);

  const clearAuthIssue = useCallback(() => setAuthIssue(null), []);
  const clearDeepLinkError = useCallback(() => setDeepLinkError(null), []);

  const pair = useCallback(
    async (input: PairServerInput): Promise<SavedConnection> => {
      const origin = normalizeMobileServerOrigin(input.serverUrl);
      if (!origin) {
        throw new MobileApiError({
          kind: "http",
          status: 400,
          message: "Enter a valid http:// or https:// Nightswatch server URL.",
        });
      }

      const trimmedCode = input.code.trim();
      if (!trimmedCode) {
        throw new MobileApiError({
          kind: "http",
          status: 400,
          message: "Enter the pairing code shown in Nightswatch Settings.",
        });
      }

      const deviceName = (input.deviceName?.trim() || getDefaultDeviceName()).slice(0, 80);

      // Verify server reachability and mobile API version before consuming the one-time code.
      await checkServerHealth(origin);

      const paired = await pairMobileServer(origin, {
        code: trimmedCode,
        deviceName,
        platform: "ios",
      });

      const saved: SavedConnection = {
        id: paired.device.id,
        serverUrl: origin,
        token: paired.token,
        deviceId: paired.device.id,
        deviceName: paired.device.deviceName,
        pairedAt: paired.device.pairedAt,
      };

      const store = storeRef.current;
      if (!store) {
        throw new Error("Connection store unavailable");
      }

      const nextState = await store.upsert(saved);
      queryClient.clear();
      setAuthIssue(null);
      setDeepLinkError(null);
      setPendingDeepLink(null);
      setStoreState(nextState);
      return saved;
    },
    [queryClient],
  );

  const selectServer = useCallback(
    async (id: string) => {
      const store = storeRef.current;
      if (!store) {
        return;
      }
      const nextState = await store.select(id);
      queryClient.clear();
      setAuthIssue(null);
      setStoreState(nextState);
    },
    [queryClient],
  );

  const disconnect = useCallback(
    async (id?: string) => {
      const targetId = id ?? activeConnection?.id;
      const store = storeRef.current;
      if (!targetId || !store) {
        return;
      }
      const nextState = await store.remove(targetId);
      queryClient.clear();
      setAuthIssue(null);
      setSseState("offline");
      setStoreState(nextState);
    },
    [activeConnection?.id, queryClient],
  );

  useEffect(() => {
    if (!hydrated || !linkingUrl || lastHandledLinkRef.current === linkingUrl) {
      return;
    }

    const parsed = parseMobilePairingUrl(linkingUrl);
    if (!parsed) {
      return;
    }

    lastHandledLinkRef.current = linkingUrl;
    setPendingDeepLink(parsed);
    setDeepLinkError(null);
    setIsPairingFromDeepLink(true);

    void pair({
      serverUrl: parsed.engineUrl,
      code: parsed.code,
      deviceName: getDefaultDeviceName(),
    })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : "Could not pair using this deep link.";
        setDeepLinkError(message);
      })
      .finally(() => {
        setIsPairingFromDeepLink(false);
      });
  }, [hydrated, linkingUrl, pair]);

  useEffect(() => {
    if (!client || appState !== "active") {
      return;
    }
    let cancelled = false;
    void Promise.all([client.getHealth(), client.getMobileStatus()])
      .then(([health, status]) => {
        if (cancelled) {
          return;
        }
        queryClient.setQueryData(mobileQueryKeys.health, health);
        queryClient.setQueryData(mobileQueryKeys.mobileStatus, status);
        setAuthIssue(null);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          reportApiError(error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [appState, client, queryClient, reportApiError]);

  useEffect(() => {
    if (!activeConnection || appState !== "active" || authIssue !== null) {
      setSseState("offline");
      return;
    }

    const coalescer = createInvalidationCoalescer((queryKey) => {
      void queryClient.invalidateQueries({ queryKey });
    }, 350);

    const stream = connectNightswatchEvents({
      serverUrl: activeConnection.serverUrl,
      token: activeConnection.token,
      fetchImpl: expoStreamingFetch,
      onStateChange: (nextState) => setSseState(nextState),
      onUnauthorized: () => {
        setAuthIssue({
          kind: "unauthorized",
          message: "This iPhone was revoked or its token is no longer valid. Pair again.",
        });
      },
      onEvent: (event) => {
        const keys = queryKeysForSseEvent(event);
        if (keys.length > 0) {
          coalescer.enqueue(keys);
        }
      },
    });

    return () => {
      coalescer.cancel();
      stream.disconnect();
    };
  }, [activeConnection, appState, authIssue, queryClient]);

  const value = useMemo<SessionContextValue>(
    () => ({
      hydrated,
      connections: storeState.connections,
      activeConnection,
      client,
      sseState,
      authIssue,
      pendingDeepLink,
      isPairingFromDeepLink,
      deepLinkError,
      pair,
      selectServer,
      disconnect,
      reportApiError,
      clearAuthIssue,
      clearDeepLinkError,
    }),
    [
      hydrated,
      storeState.connections,
      activeConnection,
      client,
      sseState,
      authIssue,
      pendingDeepLink,
      isPairingFromDeepLink,
      deepLinkError,
      pair,
      selectServer,
      disconnect,
      reportApiError,
      clearAuthIssue,
      clearDeepLinkError,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error("useSession must be used within a SessionProvider");
  }
  return ctx;
}
