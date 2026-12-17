import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { connection, readConnection, saveConnection } from "./connection";

it("canonicalizes a server origin", () => {
  expect(connection(" https://HOME.test:443/ ")).toEqual({
    mode: "remote",
    origin: "https://home.test",
  });
  expect(connection("http://[::1]:3000")).toEqual({ mode: "remote", origin: "http://[::1]:3000" });
});

it.each([
  "file:///etc",
  "javascript:alert(1)",
  "https://a:b@host",
  "http://token@host",
  "https://host/path",
  "https://host?key=x",
  "https://host#fragment",
  "https:host",
  "",
  42,
])("rejects %s", (value) => expect(connection(value)).toBeNull());

it("restores valid local and remote settings", () => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-"));
  try {
    const file = join(dir, "connection.json");
    expect(readConnection(file)).toBeNull();
    saveConnection(file, { mode: "local" });
    expect(readConnection(file)).toEqual({ mode: "local" });
    const value = { mode: "remote", origin: "http://localhost:3000" } as const;
    saveConnection(file, value);
    expect(readConnection(file)).toEqual(value);
    for (const data of [
      "{",
      JSON.stringify({ ...value, mode: "local" }),
      JSON.stringify({ ...value, origin: "file:///tmp" }),
    ]) {
      writeFileSync(file, data);
      expect(readConnection(file)).toBeNull();
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
