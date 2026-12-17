import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { LinqPhoneSchema } from "@nightswatch/shared";
import { z } from "zod";

const inbound = z.object({
  event_type: z.literal("message.received"),
  data: z.object({
    id: z.string().min(1),
    direction: z.literal("inbound"),
    service: z.literal("iMessage"),
    chat: z.object({
      id: z.string().min(1),
      is_group: z.literal(false),
      owner_handle: z.object({ handle: LinqPhoneSchema, is_me: z.literal(true) }),
    }),
    sender_handle: z.object({ handle: LinqPhoneSchema, is_me: z.literal(false) }),
    parts: z.array(z.object({ type: z.string(), value: z.unknown() })),
  }),
});
function parseInbound(raw: unknown) {
  const event = inbound.safeParse(raw);
  if (!event.success) return null;
  const { chat, sender_handle, parts, id } = event.data.data;
  const text = parts
    .flatMap((p) => (p.type === "text" && typeof p.value === "string" ? [p.value] : []))
    .join("\n")
    .trim();
  return text && text.length <= 4000
    ? { id, text, chatId: chat.id, sender: sender_handle.handle, line: chat.owner_handle.handle }
    : null;
}
export type Inbound = NonNullable<ReturnType<typeof parseInbound>>;

// --json interleaves pretty-printed objects with CLI diagnostics (including a signing secret).
export function eventReader(receive: (message: Inbound) => void) {
  let buffer = "";
  return (line: string) => {
    if (line.startsWith("{")) buffer = "";
    if (!buffer && !line.startsWith("{")) return;
    buffer += `${line}\n`;
    if (buffer.length > 256000) {
      buffer = "";
      return;
    }
    if (line !== "}" && !(line.startsWith("{") && line.endsWith("}"))) return;
    let raw: unknown;
    try {
      raw = JSON.parse(buffer);
    } catch {
      return;
    } finally {
      buffer = "";
    }
    const message = parseInbound(raw);
    if (message) receive(message);
  };
}

export function runListener(
  token: string,
  receive: (message: Inbound) => void,
  health: (ok: boolean) => void,
) {
  const home = mkdtempSync(join(tmpdir(), "nw-linq-"));
  let stopped = false;
  let retry: NodeJS.Timeout | undefined;
  let delay = 1000;
  let exiting = Promise.resolve();
  let terminate = () => {};
  function start() {
    const child = spawn("linq", ["webhooks", "listen", "--events", "message.received", "--json"], {
      env: { PATH: process.env.PATH, HOME: home, LINQ_TOKEN: token },
      stdio: ["ignore", "pipe", "ignore"],
    });
    const read = eventReader(receive);
    const lines = createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY });
    lines.on("line", (line) => {
      if (stopped) return;
      if (line.startsWith("Listening for events")) {
        health(true);
        delay = 1000;
      }
      read(line);
    });
    child.once("error", () => {}); // spawn failure also emits close
    let kill: NodeJS.Timeout | undefined;
    terminate = () => {
      child.kill("SIGTERM");
      kill = setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    };
    exiting = new Promise<void>((resolve) =>
      child.once("close", () => {
        clearTimeout(kill);
        terminate = () => {};
        lines.close();
        resolve();
        if (stopped) return;
        health(false);
        retry = setTimeout(start, delay).unref();
        delay = Math.min(60000, delay * 2);
      }),
    );
  }
  start();
  return () => {
    stopped = true;
    clearTimeout(retry);
    terminate();
    return exiting.finally(() => rmSync(home, { recursive: true, force: true }));
  };
}
