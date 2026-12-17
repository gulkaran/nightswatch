import net from "node:net";
import { createInterface } from "node:readline";
import { expect, it, onTestFinished } from "vitest";
import { ImapClient } from "./imap.js";

async function mailbox(reply: (command: string) => string | null) {
  const server = net.createServer((socket) => {
    socket.write("* OK ready\r\n");
    createInterface({ input: socket }).on("line", (line) => {
      const tag = line.split(" ")[0];
      const cmd = line.slice(line.indexOf(" ") + 1);
      const data = cmd === "LOGOUT" ? "" : reply(cmd);
      socket.write(data === null ? `${tag} NO failed\r\n` : `${data}${tag} OK done\r\n`);
    });
  });
  const host = "127.0.0.1";
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No loopback address");
  const client = new ImapClient({ host, port: address.port });
  onTestFinished(async () => {
    await client.logout();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  await client.connect();
  return client;
}

const since = new Date("2026-12-01T00:00:00Z");

it("pages forward from the oldest recent UIDs and ignores the previous maximum on an empty poll", async () => {
  const uids = Array.from({ length: 101 }, (_, i) => i + 20);
  const client = await mailbox((command) => {
    switch (command) {
      case "SELECT INBOX":
        return "* 101 EXISTS\r\n* OK [UIDVALIDITY 4147483647] valid\r\n";
      case "UID SEARCH SINCE 01-Dec-2026":
        return `* SEARCH ${uids.toReversed().join(" ")}\r\n`;
      case "UID SEARCH UID 120:*":
      case "UID SEARCH UID 121:*":
        return "* SEARCH 120\r\n";
      default:
        return null;
    }
  });
  expect(await client.selectInbox()).toEqual({ exists: 101, uidValidity: 4147483647 });
  expect(await client.searchNewUids(0, since)).toEqual(uids.slice(0, 100));
  expect(await client.searchNewUids(119, since)).toEqual([120]);
  expect(await client.searchNewUids(120, since)).toEqual([]);
});

it("reads headers without marking mail seen and fetches only the selected message despite flag updates", async () => {
  const raw = "Subject: Café\r\n\r\n";
  const full = `${raw}Body`;
  const client = await mailbox((cmd) => {
    if (cmd.startsWith("UID FETCH 7,9 (") && cmd.includes("BODY.PEEK[HEADER.FIELDS")) {
      return `* 3 FETCH (FLAGS (\\Seen))\r\n* 2 FETCH (X-GM-MSGID 18446744073709551610 X-GM-THRID 18446744073709551609 INTERNALDATE "05-Dec-2026 10:00:00 -0500" BODY[HEADER] {${Buffer.byteLength(raw)}}\r\n${raw} UID 9)\r\n`;
    }
    if (cmd === "UID FETCH 9 (UID BODY.PEEK[])") {
      return `* 1 FETCH (UID 9 FLAGS ())\r\n* 2 FETCH (UID 9 BODY[] {${Buffer.byteLength(full)}}\r\n${full})\r\n`;
    }
    if (cmd.startsWith("UID FETCH 7 ")) return "";
    return null;
  });
  expect(await client.fetchHeaders([7, 9])).toEqual([
    {
      uid: 9,
      messageId: "18446744073709551610",
      threadId: "18446744073709551609",
      raw,
      receivedAt: new Date("2026-12-05T15:00:00Z"),
    },
  ]);
  expect(await client.fetchBody(9)).toBe(full);
  expect(await client.fetchBody(7)).toBeNull();
});

it("rejects failed commands and incomplete Gmail metadata so the cursor can be retried", async () => {
  const client = await mailbox((cmd) => {
    if (cmd.startsWith("UID FETCH 5 ")) return "* 1 FETCH (UID 5 BODY[HEADER] {0}\r\n)\r\n";
    if (cmd.startsWith("UID FETCH 7 ")) return "* 2 FETCH (BODY[] {1}\r\na)\r\n";
    return null;
  });
  await expect(client.searchNewUids(3, since)).rejects.toThrow();
  await expect(client.fetchHeaders([5])).rejects.toThrow();
  await expect(client.fetchBody(6)).rejects.toThrow();
  await expect(client.fetchBody(7)).rejects.toThrow();
});
