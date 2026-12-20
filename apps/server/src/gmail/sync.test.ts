import net from "node:net";
import { createInterface } from "node:readline";
import { describe, expect, it, onTestFinished } from "vitest";
import { openTestDatabase, seedTestScenario } from "../db/test-db.js";
import { EventBus } from "../events/bus.js";
import { getAppSettings, patchAppSettings } from "../settings/index.js";
import { setConnectionSecret } from "../settings/secrets.js";
import { createGmailSync } from "./sync.js";

async function startImapDouble(
  handler: (cmd: string, connectionIndex: number) => string | "DROP" | null,
) {
  let connections = 0;
  const server = net.createServer((socket) => {
    const connIndex = ++connections;
    socket.write("* OK ready\r\n");
    createInterface({ input: socket }).on("line", (line) => {
      const tag = line.split(" ")[0];
      const cmd = line.slice(line.indexOf(" ") + 1);
      if (cmd === "LOGOUT") {
        socket.write(`${tag} OK bye\r\n`);
        socket.end();
        return;
      }
      const outcome = handler(cmd, connIndex);
      if (outcome === "DROP") {
        socket.destroy();
        return;
      }
      socket.write(outcome === null ? `${tag} NO failed\r\n` : `${outcome}${tag} OK done\r\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("No port");
  onTestFinished(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { port: addr.port, getConnections: () => connections };
}

describe("createGmailSync", () => {
  it("retries once on a transient disconnect and succeeds cleanly", async () => {
    const handle = openTestDatabase();
    onTestFinished(handle.close);
    seedTestScenario(handle.db, handle.sqlite, "manual-review");
    const imap = await startImapDouble((cmd, conn) => {
      if (cmd.startsWith("LOGIN ")) return "";
      if (cmd === "SELECT INBOX") {
        return conn === 1 ? "DROP" : "* 0 EXISTS\r\n* OK [UIDVALIDITY 42] ok\r\n";
      }
      if (cmd.startsWith("UID SEARCH ")) return "* SEARCH\r\n";
      return null;
    });
    patchAppSettings(handle.db, {
      connections: {
        gmail: {
          ...getAppSettings(handle.db).connections.gmail,
          enabled: true,
          email: "test@example.com",
          imapHost: "127.0.0.1",
          imapPort: imap.port,
        },
      },
    });
    setConnectionSecret(handle.db, "gmail_app_password", "abcd efgh ijkl mnop");

    const sync = createGmailSync(handle.db, new EventBus(), { retryDelayMs: 0 });
    expect(await sync.sync()).toBeNull();
    expect(imap.getConnections()).toBe(2);
    expect(getAppSettings(handle.db).connections.gmail.status).toBe("connected");
    expect(getAppSettings(handle.db).connections.gmail.error).toBeNull();
  });

  it("surfaces a specific sanitized error when authentication fails instead of a generic connection error", async () => {
    const handle = openTestDatabase();
    onTestFinished(handle.close);
    seedTestScenario(handle.db, handle.sqlite, "manual-review");
    const imap = await startImapDouble(() => null);
    patchAppSettings(handle.db, {
      connections: {
        gmail: {
          ...getAppSettings(handle.db).connections.gmail,
          enabled: true,
          email: "test@example.com",
          imapHost: "127.0.0.1",
          imapPort: imap.port,
        },
      },
    });
    setConnectionSecret(handle.db, "gmail_app_password", "secret-pass-1234");

    const sync = createGmailSync(handle.db, new EventBus(), { retryDelayMs: 0 });
    const error = await sync.sync();
    expect(error).toContain("authentication failed");
    expect(error).not.toContain("secret-pass-1234");
    expect(imap.getConnections()).toBe(1);
    expect(getAppSettings(handle.db).connections.gmail.status).toBe("error");
  });
});
