import type { AppSettings, NotificationKind } from "@nightswatch/shared";
import type { AppDatabase } from "../db/client.js";
import type { notifications } from "../db/schema.js";
export type Alert = typeof notifications.$inferSelect;
export type Draft = Pick<
  Alert,
  "kind" | "title" | "body" | "applicationId" | "metadata" | "dedupeKey"
>;
export const preferences = {
  "gmail.interview": "gmailInterview",
  "gmail.assessment": "gmailAssessment",
  "gmail.rejection": "gmailRejection",
  "gmail.offer": "gmailOffer",
  "gmail.needs_review": "gmailNeedsReview",
  "application.needs_input": "applicationNeedsInput",
} satisfies Record<NotificationKind, keyof AppSettings["notifications"]>;
export interface DeliveryChannel {
  afterSent?: (tx: AppDatabase, alert: Alert, content: string) => void;
  send: (content: string, id: string) => Promise<void>;

  pairedAt: string;
}
