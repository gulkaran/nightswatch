import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { HttpBindings } from "@hono/node-server";
import type { Context } from "hono";

/** Selects a file in a Finder window on the server's Mac. */
export type RevealFile = (file: string) => Promise<void>;

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export function isLoopbackAddress(address: string | undefined): boolean {
  return address !== undefined && LOOPBACK.has(address);
}

/**
 * Whether a request may reveal server files: the server runs on macOS and the TCP peer is this
 * Mac. Forwarded headers are ignored, so a request relayed by a proxy elsewhere never counts.
 */
export function canRevealFiles(
  platform: NodeJS.Platform,
  peerAddress: string | undefined,
): boolean {
  return platform === "darwin" && isLoopbackAddress(peerAddress);
}

/** The TCP peer of a request served by `@hono/node-server`, or undefined without a socket. */
export function peerAddress(c: Context): string | undefined {
  return (c.env as Partial<HttpBindings> | undefined)?.incoming?.socket?.remoteAddress;
}

const execFileAsync = promisify(execFile);

export const revealInFinder: RevealFile = async (file) => {
  await execFileAsync("open", ["-R", file]);
};
