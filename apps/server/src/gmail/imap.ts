import net from "node:net";
import tls from "node:tls";

const DEFAULT_TIMEOUT_MS = 15_000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export interface ImapConnectOptions {
  host: string;
  port: number;
  /** Defaults to true for remote hosts and false for loopback hosts. */
  tls?: boolean;
  timeoutMs?: number;
}

export interface FetchedImapMessage {
  seq: number;
  internalDate: Date | null;
  raw: string;
}

interface ParsedImapResponse {
  status: "OK" | "NO" | "BAD";
  message: string;
  lines: string[];
  literals: Buffer[];
}

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase());
}

export function formatImapDate(date: Date): string {
  const day = String(date.getUTCDate()).padStart(2, "0");
  const month = MONTHS[date.getUTCMonth()] ?? "Jan";
  const year = date.getUTCFullYear();
  return `${day}-${month}-${year}`;
}

export function quoteImapString(value: string): string {
  if (/[\r\n]/.test(value)) {
    throw new Error("IMAP string contains invalid control characters");
  }
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function parseInternalDate(line: string): Date | null {
  const match = /INTERNALDATE\s+"([^"]+)"/i.exec(line);
  if (!match?.[1]) {
    return null;
  }
  const parsed = new Date(match[1]);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export class ImapClient {
  private readonly host: string;
  private readonly port: number;
  private readonly useTls: boolean;
  private readonly timeoutMs: number;
  private socket: net.Socket | tls.TLSSocket | null = null;
  private buffer: Buffer = Buffer.alloc(0);
  private tagCounter = 0;
  private closed = false;
  private lastError: Error | null = null;
  private waiters: Array<() => void> = [];

  constructor(options: ImapConnectOptions) {
    this.host = options.host.trim();
    this.port = options.port;
    this.useTls = options.tls ?? !isLoopbackHost(this.host);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async connect(): Promise<void> {
    if (!this.host) {
      throw new Error("IMAP host is required");
    }
    if (!Number.isInteger(this.port) || this.port < 1 || this.port > 65535) {
      throw new Error(`Invalid IMAP port: ${this.port}`);
    }

    const socket = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
      let settled = false;
      const done = (err?: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        if (err) {
          sock.destroy();
          reject(err);
        } else {
          resolve(sock);
        }
      };

      const sock = this.useTls
        ? tls.connect({
            host: this.host,
            port: this.port,
            servername: net.isIP(this.host) ? undefined : this.host,
          })
        : net.connect({ host: this.host, port: this.port });

      const timer = setTimeout(() => {
        done(new Error(`IMAP connection to ${this.host}:${this.port} timed out`));
      }, this.timeoutMs);

      sock.once(this.useTls ? "secureConnect" : "connect", () => done());
      sock.once("error", (err) => done(err));
      sock.once("close", () => done(new Error("IMAP socket closed during connect")));
    });

    this.socket = socket;
    socket.setTimeout(this.timeoutMs);
    socket.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.wakeWaiters();
    });
    socket.on("timeout", () => {
      this.fail(new Error(`IMAP socket timed out after ${this.timeoutMs}ms`));
      socket.destroy();
    });
    socket.on("error", (err) => {
      this.fail(err);
    });
    socket.on("close", () => {
      this.closed = true;
      this.wakeWaiters();
    });

    const greeting = await this.readLine();
    if (!greeting.startsWith("* OK") && !greeting.startsWith("* PREAUTH")) {
      throw new Error(`Unexpected IMAP greeting: ${greeting}`);
    }
  }

  async login(email: string, password: string): Promise<void> {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      throw new Error("Gmail address and App Password are required");
    }
    const response = await this.command(
      `LOGIN ${quoteImapString(trimmedEmail)} ${quoteImapString(password)}`,
    );
    if (response.status !== "OK") {
      throw new Error("IMAP authentication failed. Check your Gmail address and App Password.");
    }
  }

  async selectInbox(): Promise<{ exists: number }> {
    const response = await this.command("SELECT INBOX");
    if (response.status !== "OK") {
      throw new Error(response.message || "Failed to select INBOX");
    }
    let exists = 0;
    for (const line of response.lines) {
      const match = /^\*\s+(\d+)\s+EXISTS\b/i.exec(line);
      if (match?.[1]) {
        exists = Number.parseInt(match[1], 10);
      }
    }
    return { exists };
  }

  async searchSince(date: Date): Promise<number[]> {
    const response = await this.command(`SEARCH SINCE ${formatImapDate(date)}`);
    if (response.status !== "OK") {
      throw new Error(response.message || "IMAP SEARCH failed");
    }
    const seqs: number[] = [];
    for (const line of response.lines) {
      const match = /^\*\s+SEARCH(?:\s+(.*))?$/i.exec(line);
      if (!match?.[1]) {
        continue;
      }
      for (const token of match[1].trim().split(/\s+/)) {
        const num = Number.parseInt(token, 10);
        if (Number.isInteger(num) && num > 0) {
          seqs.push(num);
        }
      }
    }
    return seqs;
  }

  async fetchMessages(seqs: readonly number[]): Promise<FetchedImapMessage[]> {
    const valid = seqs.filter((seq) => Number.isInteger(seq) && seq > 0);
    if (valid.length === 0) {
      return [];
    }
    const response = await this.command(`FETCH ${valid.join(",")} (INTERNALDATE BODY.PEEK[])`);
    if (response.status !== "OK") {
      throw new Error(response.message || "IMAP FETCH failed");
    }

    const messages: FetchedImapMessage[] = [];
    let literalIndex = 0;
    for (const line of response.lines) {
      const fetchMatch = /^\*\s+(\d+)\s+FETCH\s+\((.*)$/i.exec(line);
      if (!fetchMatch?.[1]) {
        continue;
      }
      const seq = Number.parseInt(fetchMatch[1], 10);
      const internalDate = parseInternalDate(line);
      const literal = response.literals[literalIndex];
      if (literal !== undefined) {
        literalIndex += 1;
        messages.push({
          seq,
          internalDate,
          raw: literal.toString("utf8"),
        });
      }
    }
    return messages;
  }

  async logout(): Promise<void> {
    if (!this.socket || this.closed) {
      return;
    }
    try {
      await this.command("LOGOUT");
    } catch {
      // Ignore errors during disconnect.
    } finally {
      this.socket?.destroy();
      this.socket = null;
      this.closed = true;
    }
  }

  private async command(cmd: string): Promise<ParsedImapResponse> {
    if (!this.socket || this.closed) {
      throw this.lastError ?? new Error("IMAP client is not connected");
    }
    this.tagCounter += 1;
    const tag = `A${String(this.tagCounter).padStart(4, "0")}`;
    await new Promise<void>((resolve, reject) => {
      this.socket?.write(`${tag} ${cmd}\r\n`, (err) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });

    const lines: string[] = [];
    const literals: Buffer[] = [];
    const taggedPattern = new RegExp(`^${tag}\\s+(OK|NO|BAD)(?:\\s+(.*))?$`, "i");

    for (;;) {
      let line = await this.readLine();
      const tagged = taggedPattern.exec(line);
      if (tagged?.[1]) {
        return {
          status: tagged[1].toUpperCase() as "OK" | "NO" | "BAD",
          message: (tagged[2] ?? "").trim(),
          lines,
          literals,
        };
      }

      // Consume any IMAP literal blocks {N}\r\n<N bytes> attached to this untagged response.
      for (;;) {
        const literalMatch = /\{(\d+)\}$/.exec(line);
        if (!literalMatch?.[1]) {
          break;
        }
        const byteLength = Number.parseInt(literalMatch[1], 10);
        const literalBytes = await this.readBytes(byteLength);
        literals.push(literalBytes);
        const remainder = await this.readLine();
        line = `${line} ${remainder}`;
      }

      lines.push(line);
    }
  }

  private async readLine(): Promise<string> {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      const idx = this.buffer.indexOf("\r\n");
      if (idx !== -1) {
        const line = this.buffer.subarray(0, idx).toString("utf8");
        this.buffer = this.buffer.subarray(idx + 2);
        return line;
      }
      if (this.lastError) {
        throw this.lastError;
      }
      if (this.closed) {
        throw new Error("IMAP connection closed unexpectedly");
      }
      await this.waitForData(deadline);
    }
  }

  private async readBytes(length: number): Promise<Buffer> {
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      if (this.buffer.length >= length) {
        const slice = Buffer.from(this.buffer.subarray(0, length));
        this.buffer = this.buffer.subarray(length);
        return slice;
      }
      if (this.lastError) {
        throw this.lastError;
      }
      if (this.closed) {
        throw new Error("IMAP connection closed while reading literal");
      }
      await this.waitForData(deadline);
    }
  }

  private waitForData(deadline: number): Promise<void> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      return Promise.reject(new Error(`IMAP read timed out after ${this.timeoutMs}ms`));
    }
    return new Promise<void>((resolve, reject) => {
      const onWake = () => {
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((fn) => fn !== onWake);
        reject(new Error(`IMAP read timed out after ${this.timeoutMs}ms`));
      }, remaining);
      this.waiters.push(onWake);
    });
  }

  private fail(error: Error): void {
    if (!this.lastError) {
      this.lastError = error;
    }
    this.wakeWaiters();
  }

  private wakeWaiters(): void {
    const pending = this.waiters.splice(0);
    for (const wake of pending) {
      wake();
    }
  }
}
