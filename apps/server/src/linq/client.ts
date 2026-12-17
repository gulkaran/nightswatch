import { z } from "zod";
import { ravenVCard } from "./vcard.js";

const base = "https://api.linqapp.com/api/partner/v3";
const lines = z.object({
  phone_numbers: z.array(
    z.object({
      phone_number: z.string().regex(/^\+[1-9]\d{6,14}$/),
      line_status: z.string(),
      line_type: z.string(),
    }),
  ),
});
const upload = z.object({
  attachment_id: z.string(),
  upload_url: z.string().url().startsWith("https://"),
  required_headers: z.record(z.string()),
});
const receipt = z.object({
  chat_id: z.string(),
  message: z.object({ id: z.string(), delivery_status: z.string() }),
});
type Part = { type: "text"; value: string } | { type: "media"; attachment_id: string };

export function createLinqClient(token: string, request: typeof fetch = fetch) {
  async function api(path: string, method: "POST" | "GET", body?: unknown) {
    const res = await request(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Linq HTTP ${res.status}`);
    return res;
  }
  async function send(chatId: string, parts: Part[], key?: string) {
    const res = await api(`/chats/${encodeURIComponent(chatId)}/messages`, "POST", {
      message: { parts, idempotency_key: key, preferred_service: "iMessage" },
    });
    const sent = receipt.parse(await res.json());
    if (sent.chat_id !== chatId || sent.message.delivery_status === "failed")
      throw new Error("Linq send failed");
    return sent.message.id;
  }
  return {
    async testConnection(preferred?: string | null) {
      const res = await api("/phone_numbers", "GET");
      const available = lines
        .parse(await res.json())
        .phone_numbers.filter(
          (line) => line.line_status === "ACTIVE" && line.line_type === "iMessage",
        );
      const line = available.find((l) => l.phone_number === preferred) ?? available[0];
      if (!line) throw new Error("No active iMessage line");
      return line.phone_number;
    },
    sendMessage: (chatId: string, text: string, key?: string) =>
      send(chatId, [{ type: "text", value: text }], key),
    async sendTypingIndicator(chatId: string) {
      await api(`/chats/${encodeURIComponent(chatId)}/typing`, "POST");
    },
    async sendVCard(chatId: string, number: string, welcome: string) {
      const body = ravenVCard(number);
      const res = await api("/attachments", "POST", {
        filename: "Raven.vcf",
        content_type: "text/vcard",
        size_bytes: Buffer.byteLength(body),
      });
      const file = upload.parse(await res.json());
      const put = await request(file.upload_url, {
        method: "PUT",
        headers: file.required_headers,
        body,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!put.ok) throw new Error("Raven upload failed");
      return send(chatId, [
        { type: "text", value: welcome },
        { type: "media", attachment_id: file.attachment_id },
      ]);
    },
  };
}
export type LinqClient = ReturnType<typeof createLinqClient>;
