import { type Connection, EngineError, normalizeEngineUrl, status } from "./engine.js";

export const DEFAULT_ENGINE_URL = "http://127.0.0.1:3000";
const STORAGE_KEY = "connection";

/** What this browser keeps about its engine: the address, and the token once paired. */
export interface StoredConnection {
  engineUrl: string;
  pairing: { token: string; deviceName: string } | null;
}

/** How the engine answers this browser right now. */
export type ConnectionState =
  | { kind: "unpaired"; engineUrl: string }
  | { kind: "connected"; engineUrl: string; deviceName: string }
  /** Settings revoked this browser's token. */
  | { kind: "revoked"; engineUrl: string }
  /** The engine pins NIGHTSWATCH_EXTENSION_ID to another extension. */
  | { kind: "refused"; engineUrl: string }
  | { kind: "unreachable"; engineUrl: string; error: string };

function parseStored(raw: unknown): StoredConnection {
  if (!raw || typeof raw !== "object") {
    return { engineUrl: DEFAULT_ENGINE_URL, pairing: null };
  }
  const value = raw as Record<string, unknown>;
  const engineUrl =
    typeof value.engineUrl === "string" ? normalizeEngineUrl(value.engineUrl) : null;
  const pairing = value.pairing as Record<string, unknown> | null | undefined;
  return {
    engineUrl: engineUrl ?? DEFAULT_ENGINE_URL,
    pairing:
      pairing && typeof pairing.token === "string" && typeof pairing.deviceName === "string"
        ? { token: pairing.token, deviceName: pairing.deviceName }
        : null,
  };
}

export async function loadConnection(): Promise<StoredConnection> {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  return parseStored(stored[STORAGE_KEY]);
}

export async function saveConnection(connection: StoredConnection): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: connection });
}

/** Calls `listener` whenever the stored connection changes, in any of the extension's pages. */
export function onConnectionChanged(listener: (connection: StoredConnection) => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes[STORAGE_KEY];
    if (area === "local" && change) {
      listener(parseStored(change.newValue));
    }
  });
}

export function pairedConnection(stored: StoredConnection): Connection | null {
  return stored.pairing ? { engineUrl: stored.engineUrl, token: stored.pairing.token } : null;
}

/** Only a loopback proxy may direct the pairing token to another loopback port. */
export async function directConnection(
  stored: StoredConnection,
  hint?: string,
): Promise<StoredConnection> {
  if (!stored.pairing || !hint || hint === stored.engineUrl) return stored;
  const local = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/;
  if (!local.test(stored.engineUrl) || !local.test(hint)) return stored;
  try {
    await status({ engineUrl: hint, token: stored.pairing.token });
    return { ...stored, engineUrl: hint };
  } catch {
    return stored;
  }
}

/** Asks the engine whether this browser is still paired, and names the answer. */
export async function probeConnection(stored: StoredConnection): Promise<ConnectionState> {
  const { engineUrl, pairing } = stored;
  if (!pairing) {
    return { kind: "unpaired", engineUrl };
  }
  try {
    const reply = await status({ engineUrl, token: pairing.token });
    const direct = await directConnection(stored, reply.engineUrl);
    if (direct !== stored) {
      const latest = await loadConnection();
      if (latest.pairing?.token === pairing.token && latest.engineUrl === engineUrl) {
        await saveConnection(direct);
      }
    }
    const { extension } = reply;
    return { kind: "connected", engineUrl: direct.engineUrl, deviceName: extension.deviceName };
  } catch (error) {
    if (error instanceof EngineError && error.status === 401) {
      return { kind: "revoked", engineUrl };
    }
    if (error instanceof EngineError && error.status === 403) {
      return { kind: "refused", engineUrl };
    }
    return {
      kind: "unreachable",
      engineUrl,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** One sentence for the connection, as both the options page and the panel show it. */
export function describeConnection(state: ConnectionState): string {
  switch (state.kind) {
    case "unpaired":
      return "Not paired. Enter a pairing code from Nightswatch Settings.";
    case "connected":
      return `Connected to ${state.engineUrl} as ${state.deviceName}.`;
    case "revoked":
      return "Nightswatch revoked this browser. Pair it again with a new code.";
    case "refused":
      return `Nightswatch at ${state.engineUrl} only accepts another extension id.`;
    case "unreachable":
      return `Can't reach Nightswatch at ${state.engineUrl}. Is it running?`;
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}
