import { normalizeMobileServerOrigin } from "@nightswatch/shared";
import { z } from "zod";

export const SavedConnectionSchema = z.object({
  id: z.string().min(1),
  serverUrl: z
    .string()
    .min(1)
    .transform((raw, ctx) => {
      const normalized = normalizeMobileServerOrigin(raw);
      if (!normalized) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Invalid server URL",
        });
        return z.NEVER;
      }
      return normalized;
    }),
  token: z.string().min(1),
  deviceId: z.string().min(1),
  deviceName: z.string().min(1),
  pairedAt: z.string().datetime({ offset: true }),
});
export type SavedConnection = z.infer<typeof SavedConnectionSchema>;

export interface ConnectionStoreState {
  activeId: string | null;
  connections: SavedConnection[];
}

export const EMPTY_CONNECTION_STATE: ConnectionStoreState = Object.freeze({
  activeId: null,
  connections: [],
});

const ConnectionMetadataSchema = z.object({
  id: z.string().min(1),
  serverUrl: z.string().min(1),
  deviceId: z.string().min(1),
  deviceName: z.string().min(1),
  pairedAt: z.string().datetime({ offset: true }),
});

const StoredIndexSchema = z.object({
  activeId: z.string().min(1).nullable(),
  connections: z.array(ConnectionMetadataSchema),
});

const CONNECTIONS_INDEX_KEY = "nightswatch.connections.v1";
const TOKEN_KEY_PREFIX = "nightswatch.token.v1.";

export interface SecureKeyValueStorage {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

function sanitizeStorageKeySegment(value: string): string {
  const sanitized = value.replace(/[^A-Za-z0-9._-]/g, "_");
  return sanitized.length > 0 ? sanitized : "default";
}

function tokenKeyForConnection(id: string): string {
  return `${TOKEN_KEY_PREFIX}${sanitizeStorageKeySegment(id)}`;
}

export function normalizeConnectionState(state: ConnectionStoreState): ConnectionStoreState {
  const seenIds = new Set<string>();
  const connections: SavedConnection[] = [];

  for (const raw of state.connections) {
    const parsed = SavedConnectionSchema.safeParse(raw);
    if (!parsed.success || seenIds.has(parsed.data.id)) {
      continue;
    }
    seenIds.add(parsed.data.id);
    connections.push(parsed.data);
  }

  if (connections.length === 0) {
    return { activeId: null, connections: [] };
  }

  const activeExists =
    state.activeId !== null && connections.some((conn) => conn.id === state.activeId);
  return {
    activeId: activeExists ? state.activeId : (connections[0]?.id ?? null),
    connections,
  };
}

export function upsertConnection(
  state: ConnectionStoreState,
  input: SavedConnection,
): ConnectionStoreState {
  const parsed = SavedConnectionSchema.parse(input);
  const remaining = state.connections.filter(
    (conn) => conn.id !== parsed.id && conn.serverUrl !== parsed.serverUrl,
  );
  return {
    activeId: parsed.id,
    connections: [parsed, ...remaining],
  };
}

export function removeConnection(state: ConnectionStoreState, id: string): ConnectionStoreState {
  const remaining = state.connections.filter((conn) => conn.id !== id);
  if (remaining.length === state.connections.length) {
    return state;
  }
  const activeId =
    state.activeId === id
      ? (remaining[0]?.id ?? null)
      : remaining.some((conn) => conn.id === state.activeId)
        ? state.activeId
        : (remaining[0]?.id ?? null);
  return {
    activeId,
    connections: remaining,
  };
}

export function selectConnection(state: ConnectionStoreState, id: string): ConnectionStoreState {
  if (!state.connections.some((conn) => conn.id === id)) {
    return state;
  }
  if (state.activeId === id) {
    return state;
  }
  return {
    ...state,
    activeId: id,
  };
}

export function getActiveConnection(state: ConnectionStoreState): SavedConnection | null {
  if (!state.activeId) {
    return null;
  }
  return state.connections.find((conn) => conn.id === state.activeId) ?? null;
}

async function resolveDefaultSecureStorage(): Promise<SecureKeyValueStorage> {
  const SecureStore = await import("expo-secure-store");
  const options = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };
  return {
    getItemAsync: (key) => SecureStore.getItemAsync(key, options),
    setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, options),
    deleteItemAsync: (key) => SecureStore.deleteItemAsync(key, options),
  };
}

export class KeychainConnectionStore {
  private storagePromise: Promise<SecureKeyValueStorage>;

  constructor(storage?: SecureKeyValueStorage) {
    this.storagePromise = storage ? Promise.resolve(storage) : resolveDefaultSecureStorage();
  }

  private async readStoredIndex(
    storage: SecureKeyValueStorage,
  ): Promise<z.infer<typeof StoredIndexSchema> | null> {
    const raw = await storage.getItemAsync(CONNECTIONS_INDEX_KEY);
    if (!raw) {
      return null;
    }
    try {
      const parsed = StoredIndexSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async load(): Promise<ConnectionStoreState> {
    const storage = await this.storagePromise;
    const index = await this.readStoredIndex(storage);
    if (!index) {
      return { activeId: null, connections: [] };
    }

    const hydrated: SavedConnection[] = [];
    for (const meta of index.connections) {
      const token = await storage.getItemAsync(tokenKeyForConnection(meta.id));
      if (!token) {
        continue;
      }
      const parsed = SavedConnectionSchema.safeParse({ ...meta, token });
      if (parsed.success) {
        hydrated.push(parsed.data);
      }
    }

    return normalizeConnectionState({
      activeId: index.activeId,
      connections: hydrated,
    });
  }

  async save(state: ConnectionStoreState): Promise<void> {
    const storage = await this.storagePromise;
    const normalized = normalizeConnectionState(state);
    const previousIndex = await this.readStoredIndex(storage);
    const nextIds = new Set(normalized.connections.map((conn) => conn.id));

    for (const conn of normalized.connections) {
      await storage.setItemAsync(tokenKeyForConnection(conn.id), conn.token);
    }

    const metadata = normalized.connections.map(({ token: _token, ...rest }) => rest);
    await storage.setItemAsync(
      CONNECTIONS_INDEX_KEY,
      JSON.stringify({ activeId: normalized.activeId, connections: metadata }),
    );

    if (previousIndex) {
      for (const prev of previousIndex.connections) {
        if (!nextIds.has(prev.id)) {
          await storage.deleteItemAsync(tokenKeyForConnection(prev.id));
        }
      }
    }
  }

  async upsert(connection: SavedConnection): Promise<ConnectionStoreState> {
    const current = await this.load();
    const next = upsertConnection(current, connection);
    await this.save(next);
    return next;
  }

  async remove(id: string): Promise<ConnectionStoreState> {
    const current = await this.load();
    const next = removeConnection(current, id);
    await this.save(next);
    return next;
  }

  async select(id: string): Promise<ConnectionStoreState> {
    const current = await this.load();
    const next = selectConnection(current, id);
    await this.save(next);
    return next;
  }

  async clear(): Promise<void> {
    const storage = await this.storagePromise;
    const previousIndex = await this.readStoredIndex(storage);
    if (previousIndex) {
      for (const prev of previousIndex.connections) {
        await storage.deleteItemAsync(tokenKeyForConnection(prev.id));
      }
    }
    await storage.deleteItemAsync(CONNECTIONS_INDEX_KEY);
  }
}
