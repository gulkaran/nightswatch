import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/client.js";
import { getAppSettings, updateAppSettings } from "../settings/index.js";
import { setConnectionSecret } from "../settings/secrets.js";
import { pollGmailVerificationCode, testGmailConnection } from "./service.js";
import {
  extractVerificationCodeFromEmail,
  findVerificationCode,
  parseRawEmail,
} from "./verification-code.js";

interface MockImapMessage {
  internalDate: string;
  raw: string;
}

interface MockImapServer {
  host: string;
  port: number;
  messages: MockImapMessage[];
  searchCount: number;
  close: () => Promise<void>;
}

async function startMockImapServer(options: {
  expectedEmail: string;
  expectedPassword: string;
  messages?: MockImapMessage[];
  onSearch?: (searchCount: number, messages: MockImapMessage[]) => void;
}): Promise<MockImapServer> {
  const messages: MockImapMessage[] = [...(options.messages ?? [])];
  let searchCount = 0;

  const server = net.createServer((socket) => {
    socket.write("* OK Mock IMAP ready\r\n");
    let buffer = "";
    let authenticated = false;

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      for (;;) {
        const idx = buffer.indexOf("\r\n");
        if (idx === -1) {
          break;
        }
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const space = line.indexOf(" ");
        if (space === -1) {
          continue;
        }
        const tag = line.slice(0, space);
        const rest = line.slice(space + 1).trim();

        if (/^LOGIN\s+/i.test(rest)) {
          const match = /^LOGIN\s+"((?:\\.|[^"\\])*)"\s+"((?:\\.|[^"\\])*)"$/i.exec(rest);
          const email = match?.[1]?.replace(/\\(["\\])/g, "$1") ?? "";
          const password = match?.[2]?.replace(/\\(["\\])/g, "$1") ?? "";
          if (email === options.expectedEmail && password === options.expectedPassword) {
            authenticated = true;
            socket.write(`${tag} OK LOGIN completed\r\n`);
          } else {
            socket.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`);
          }
          continue;
        }

        if (/^SELECT\s+INBOX$/i.test(rest)) {
          if (!authenticated) {
            socket.write(`${tag} NO Not authenticated\r\n`);
            continue;
          }
          socket.write(`* ${messages.length} EXISTS\r\n`);
          socket.write(`${tag} OK [READ-WRITE] SELECT completed\r\n`);
          continue;
        }

        if (/^SEARCH\s+SINCE\s+/i.test(rest)) {
          if (!authenticated) {
            socket.write(`${tag} NO Not authenticated\r\n`);
            continue;
          }
          searchCount += 1;
          options.onSearch?.(searchCount, messages);
          const seqs = messages.map((_m, index) => index + 1).join(" ");
          socket.write(`* SEARCH${seqs ? ` ${seqs}` : ""}\r\n`);
          socket.write(`${tag} OK SEARCH completed\r\n`);
          continue;
        }

        if (/^FETCH\s+/i.test(rest)) {
          if (!authenticated) {
            socket.write(`${tag} NO Not authenticated\r\n`);
            continue;
          }
          const fetchMatch = /^FETCH\s+([0-9,]+)\s+/i.exec(rest);
          const seqs = (fetchMatch?.[1] ?? "")
            .split(",")
            .map((value) => Number.parseInt(value, 10))
            .filter((value) => Number.isInteger(value) && value >= 1 && value <= messages.length);
          for (const seq of seqs) {
            const msg = messages[seq - 1];
            if (!msg) {
              continue;
            }
            const bytes = Buffer.from(msg.raw, "utf8");
            socket.write(
              `* ${seq} FETCH (INTERNALDATE "${msg.internalDate}" BODY[] {${bytes.length}}\r\n`,
            );
            socket.write(bytes);
            socket.write(")\r\n");
          }
          socket.write(`${tag} OK FETCH completed\r\n`);
          continue;
        }

        if (/^LOGOUT$/i.test(rest)) {
          socket.write("* BYE Mock IMAP logging out\r\n");
          socket.write(`${tag} OK LOGOUT completed\r\n`);
          socket.end();
          continue;
        }

        socket.write(`${tag} BAD Unsupported command\r\n`);
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Mock IMAP server failed to bind");
  }

  return {
    host: "127.0.0.1",
    port: address.port,
    messages,
    get searchCount() {
      return searchCount;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

describe("verification-code parser", () => {
  it("extracts Greenhouse 8-character alphanumeric security codes", () => {
    const raw = [
      "From: no-reply@us.greenhouse-mail.io",
      "Subject: Security code for your application to Discord",
      "Date: Wed, 16 Dec 2026 00:46:00 +0000",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Copy and paste this code into the security code field on your application:",
      "",
      "aB3dE6gH",
      "",
      "Thanks,",
      "Discord Recruiting",
    ].join("\r\n");

    const parsed = parseRawEmail(raw);
    expect(extractVerificationCodeFromEmail(parsed)).toBe("aB3dE6gH");
  });

  it("extracts 6-digit numeric verification codes", () => {
    const raw = [
      "From: notifications@ashbyhq.com",
      "Subject: Your verification code",
      "Date: Wed, 16 Dec 2026 00:46:00 +0000",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Your verification code is 482910. It expires in 10 minutes.",
    ].join("\r\n");

    expect(extractVerificationCodeFromEmail(parseRawEmail(raw))).toBe("482910");
  });

  it("decodes quoted-printable HTML emails without matching CSS hex colors or URLs", () => {
    const raw = [
      "From: Greenhouse <no-reply@greenhouse.io>",
      "Subject: Security code for your application",
      "Date: Wed, 16 Dec 2026 00:46:00 +0000",
      "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "<html><head><style>.btn { color: #1a2b3c; background: #ff00aa; }</style></head>",
      "<body>",
      '<p>Visit <a href="https://job-boards.greenhouse.io/discord/jobs/8942144002">your application</a>.</p>',
      "<p>Enter the following security code=3A</p>",
      '<div style="font-size:24px;color:#334455"><strong>ZX89Q2LP</strong></div>',
      "</body></html>",
    ].join("\r\n");

    expect(extractVerificationCodeFromEmail(parseRawEmail(raw))).toBe("ZX89Q2LP");
  });

  it("ignores stale emails older than requestedAt - 30s and non-verification emails", () => {
    const requestedAt = new Date("2026-12-16T00:46:00.000Z");
    const staleRaw = [
      "From: no-reply@greenhouse.io",
      "Subject: Security code for your application",
      "Date: Wed, 16 Dec 2026 00:44:00 +0000",
      "",
      "Your security code is OLD12345",
    ].join("\r\n");

    const nonVerificationRaw = [
      "From: no-reply@greenhouse.io",
      "Subject: Thank you for applying to Discord",
      "Date: Wed, 16 Dec 2026 00:46:10 +0000",
      "",
      "We received your application and will review your password and details soon.",
    ].join("\r\n");

    const freshRaw = [
      "From: no-reply@greenhouse.io",
      "Subject: Security code for your application to Discord",
      "Date: Wed, 16 Dec 2026 00:46:15 +0000",
      "",
      "Your security code: ABCD1234",
    ].join("\r\n");

    const found = findVerificationCode(
      [{ raw: staleRaw }, { raw: nonVerificationRaw }, { raw: freshRaw }],
      { requestedAt, company: "Discord", source: "greenhouse" },
    );
    expect(found?.code).toBe("ABCD1234");

    const noneFound = findVerificationCode([{ raw: staleRaw }, { raw: nonVerificationRaw }], {
      requestedAt,
      company: "Discord",
    });
    expect(noneFound).toBeNull();

    // Unrelated verification email from another site must never match a specific ATS/company query.
    const unrelatedRaw = [
      "From: security@example.com",
      "Subject: Your verification code",
      "Date: Wed, 16 Dec 2026 00:46:20 +0000",
      "",
      "Your verification code is BADX9876.",
    ].join("\r\n");
    const rejectedUnrelated = findVerificationCode([{ raw: unrelatedRaw }], {
      requestedAt,
      company: "Discord",
      source: "greenhouse",
    });
    expect(rejectedUnrelated).toBeNull();
  });
});

describe("Gmail IMAP integration", () => {
  it("tests connection against a loopback IMAP server and persists status", async () => {
    const imap = await startMockImapServer({
      expectedEmail: "alex@gmail.com",
      expectedPassword: "abcdefghijklmnop",
    });
    cleanups.push(() => imap.close());

    const handle = openDatabase(":memory:");
    cleanups.push(() => handle.close());

    updateAppSettings(handle.db, {
      connections: {
        ...getAppSettings(handle.db).connections,
        gmail: {
          ...getAppSettings(handle.db).connections.gmail,
          enabled: true,
          email: "alex@gmail.com",
          imapHost: imap.host,
          imapPort: imap.port,
        },
      },
    });
    // Google displays 16-char App Passwords with spaces.
    setConnectionSecret(handle.db, "gmail_app_password", "abcd efgh ijkl mnop");

    const okResult = await testGmailConnection(handle.db);
    expect(okResult.ok).toBe(true);
    expect(okResult.message).toContain(imap.host);
    expect(getAppSettings(handle.db).connections.gmail).toMatchObject({
      status: "connected",
      error: null,
      hasAppPassword: true,
    });

    // Wrong password persists sanitized error status and never leaks the password.
    setConnectionSecret(handle.db, "gmail_app_password", "wrong password");
    const errResult = await testGmailConnection(handle.db);
    expect(errResult.ok).toBe(false);
    expect(errResult.message).toMatch(/IMAP authentication failed/i);
    expect(errResult.message).not.toContain("wrong");
    expect(getAppSettings(handle.db).connections.gmail).toMatchObject({
      status: "error",
      hasAppPassword: true,
    });
    expect(getAppSettings(handle.db).connections.gmail.error).toMatch(
      /IMAP authentication failed/i,
    );
    expect(getAppSettings(handle.db).connections.gmail.error).not.toContain("wrong");
  });

  it("polls IMAP until a matching verification email arrives", async () => {
    const requestedAt = new Date("2026-12-16T00:46:00.000Z");
    const imap = await startMockImapServer({
      expectedEmail: "alex@gmail.com",
      expectedPassword: "abcdefghijklmnop",
      onSearch(count, messages) {
        if (count === 2) {
          messages.push({
            internalDate: "16-Dec-2026 00:46:05 +0000",
            raw: [
              "From: no-reply@us.greenhouse-mail.io",
              "Subject: Security code for your application to Discord",
              "Date: Wed, 16 Dec 2026 00:46:05 +0000",
              "Content-Type: text/plain; charset=utf-8",
              "",
              "Your security code is: GH98K7P2",
            ].join("\r\n"),
          });
        }
      },
    });
    cleanups.push(() => imap.close());

    const controller = new AbortController();
    const code = await pollGmailVerificationCode({
      email: "alex@gmail.com",
      appPassword: "abcd efgh ijkl mnop",
      imapHost: imap.host,
      imapPort: imap.port,
      requestedAt,
      company: "Discord",
      source: "greenhouse",
      pollIntervalMs: 25,
      signal: controller.signal,
    });

    expect(code).toBe("GH98K7P2");
    expect(imap.searchCount).toBe(2);
  });
});
