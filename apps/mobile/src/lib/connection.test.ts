import { describe, expect, it } from "vitest";
import {
  EMPTY_CONNECTION_STATE,
  KeychainConnectionStore,
  type SavedConnection,
  type SecureKeyValueStorage,
  getActiveConnection,
  removeConnection,
  selectConnection,
  upsertConnection,
} from "./connection";

const NOW = "2026-12-22T02:45:00.000Z";

function createMemoryStorage(): SecureKeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItemAsync(key) {
      return data.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      data.set(key, value);
    },
    async deleteItemAsync(key) {
      data.delete(key);
    },
  };
}

function makeConnection(overrides: Partial<SavedConnection> = {}): SavedConnection {
  return {
    id: "conn-mac-home",
    serverUrl: "https://mac.tailnet.ts.net",
    token: "nwm_token_alpha",
    deviceId: "mob-111111111111",
    deviceName: "Gulkaran's iPhone",
    pairedAt: NOW,
    ...overrides,
  };
}

describe("connection state reducers", () => {
  it("upserts a connection, normalizes its origin, and marks it active", () => {
    const first = makeConnection({
      serverUrl: "https://Mac.Tailnet.ts.net:443/settings?tab=mobile",
    });
    const next = upsertConnection(EMPTY_CONNECTION_STATE, first);

    expect(next.activeId).toBe("conn-mac-home");
    expect(next.connections).toHaveLength(1);
    expect(next.connections[0]?.serverUrl).toBe("https://mac.tailnet.ts.net");
    expect(getActiveConnection(next)?.id).toBe("conn-mac-home");
  });

  it("replaces an existing connection with the same serverUrl while preserving other servers", () => {
    const home = makeConnection({
      id: "conn-1",
      serverUrl: "https://home.tailnet.ts.net",
      token: "nwm_old",
    });
    const office = makeConnection({
      id: "conn-2",
      serverUrl: "http://127.0.0.1:3000",
      token: "nwm_office",
      deviceId: "mob-222222222222",
    });
    const repariedHome = makeConnection({
      id: "conn-3",
      serverUrl: "https://home.tailnet.ts.net/",
      token: "nwm_fresh",
      deviceId: "mob-333333333333",
    });

    let state = upsertConnection(EMPTY_CONNECTION_STATE, home);
    state = upsertConnection(state, office);
    state = upsertConnection(state, repariedHome);

    expect(state.activeId).toBe("conn-3");
    expect(state.connections.map((c) => c.id)).toEqual(["conn-3", "conn-2"]);
    expect(getActiveConnection(state)?.token).toBe("nwm_fresh");
  });

  it("switches active connection and ignores unknown ids", () => {
    const first = makeConnection({ id: "conn-1", serverUrl: "https://one.example.com" });
    const second = makeConnection({ id: "conn-2", serverUrl: "https://two.example.com" });
    let state = upsertConnection(EMPTY_CONNECTION_STATE, first);
    state = upsertConnection(state, second);

    expect(state.activeId).toBe("conn-2");

    const selected = selectConnection(state, "conn-1");
    expect(selected.activeId).toBe("conn-1");
    expect(getActiveConnection(selected)?.serverUrl).toBe("https://one.example.com");

    expect(selectConnection(selected, "does-not-exist")).toBe(selected);
  });

  it("removes active connection and falls back to the next saved server or null", () => {
    const first = makeConnection({ id: "conn-1", serverUrl: "https://one.example.com" });
    const second = makeConnection({ id: "conn-2", serverUrl: "https://two.example.com" });
    let state = upsertConnection(EMPTY_CONNECTION_STATE, first);
    state = upsertConnection(state, second);

    const afterRemovingActive = removeConnection(state, "conn-2");
    expect(afterRemovingActive.activeId).toBe("conn-1");
    expect(afterRemovingActive.connections).toHaveLength(1);

    const empty = removeConnection(afterRemovingActive, "conn-1");
    expect(empty.activeId).toBeNull();
    expect(empty.connections).toEqual([]);
    expect(getActiveConnection(empty)).toBeNull();
  });
});

describe("KeychainConnectionStore", () => {
  it("persists connections with separate token keys and removes orphaned token keys on delete", async () => {
    const storage = createMemoryStorage();
    const store = new KeychainConnectionStore(storage);

    expect(await store.load()).toEqual({ activeId: null, connections: [] });

    const first = makeConnection({ id: "conn-a", serverUrl: "https://a.example.com" });
    const second = makeConnection({
      id: "conn-b",
      serverUrl: "https://b.example.com",
      token: "nwm_token_beta",
      deviceId: "mob-bbbbbbbbbbbb",
    });

    await store.upsert(first);
    await store.upsert(second);

    const loaded = await store.load();
    expect(loaded.activeId).toBe("conn-b");
    expect(loaded.connections).toHaveLength(2);
    // Index must not embed raw bearer tokens alongside metadata.
    const indexPayload = storage.data.get("nightswatch.connections.v1") ?? "";
    expect(indexPayload).not.toContain("nwm_token_alpha");
    expect(indexPayload).not.toContain("nwm_token_beta");
    expect(storage.data.get("nightswatch.token.v1.conn-a")).toBe("nwm_token_alpha");
    expect(storage.data.get("nightswatch.token.v1.conn-b")).toBe("nwm_token_beta");

    await store.select("conn-a");
    expect((await store.load()).activeId).toBe("conn-a");

    await store.remove("conn-b");
    const afterRemove = await store.load();
    expect(afterRemove.activeId).toBe("conn-a");
    expect(afterRemove.connections.map((c) => c.id)).toEqual(["conn-a"]);
    expect(storage.data.has("nightswatch.token.v1.conn-b")).toBe(false);

    await store.clear();
    expect(await store.load()).toEqual({ activeId: null, connections: [] });
    expect(storage.data.size).toBe(0);
  });

  it("drops corrupted index JSON or connections missing a token cleanly on load", async () => {
    const storage = createMemoryStorage();
    const store = new KeychainConnectionStore(storage);

    storage.data.set("nightswatch.connections.v1", "{not-json");
    expect(await store.load()).toEqual({ activeId: null, connections: [] });

    const valid = makeConnection({ id: "conn-good", serverUrl: "https://good.example.com" });
    const missingToken = makeConnection({
      id: "conn-missing",
      serverUrl: "https://missing.example.com",
    });
    await store.save({ activeId: "conn-missing", connections: [missingToken, valid] });
    storage.data.delete("nightswatch.token.v1.conn-missing");

    const loaded = await store.load();
    expect(loaded.activeId).toBe("conn-good");
    expect(loaded.connections).toEqual([valid]);
  });
});
