import type { Incoming } from "../gmail/feed.js";
import type { Draft } from "./types.js";
export function gmailAlert(
  message: Pick<Incoming, "messageId" | "sender" | "subject" | "snippet" | "category">,
  app?: { id: string; company: string; title: string },
): Draft | null {
  const { category, sender, subject, snippet, messageId } = message;
  if (category === "confirmation" && app) return null;
  const kind =
    !app || category === "unknown" || category === "confirmation" ? "needs_review" : category;
  const label = {
    needs_review: "Email needs review",
    interview: "Interview",
    assessment: "Assessment",
    offer: "Possible offer",
    rejection: "Possible rejection",
  }[kind];
  return {
    kind: `gmail.${kind}`,
    dedupeKey: `gmail:${messageId}`,
    title: app ? `${label} · ${app.company} — ${app.title}` : label,
    body: [sender, subject, snippet].filter(Boolean).join("\n").slice(0, 700),
    applicationId: app?.id ?? null,
    metadata: { messageId, category },
  };
}
