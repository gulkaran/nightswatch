import { readFileSync, writeFileSync } from "node:fs";

export type Connection = { mode: "remote"; origin: string };

export function webUrl(input: unknown): URL | null {
  if (typeof input !== "string" || !/^https?:\/\/[^/\\\s]/i.test(input)) return null;
  const url = URL.parse(input);
  return url && !url.username && !url.password ? url : null;
}

export function connection(input: unknown): Connection | null {
  const url = webUrl(typeof input === "string" ? input.trim() : input);
  if (!url || url.href !== `${url.origin}/`) return null;
  return { mode: "remote", origin: url.origin };
}

export function readConnection(path: string): Connection | null {
  try {
    const saved = JSON.parse(readFileSync(path, "utf8"));
    return saved?.mode === "remote" ? connection(saved.origin) : null;
  } catch {
    return null;
  }
}

export function saveConnection(path: string, value: Connection) {
  writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
}
