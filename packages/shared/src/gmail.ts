import { z } from "zod";
import { ApplicationStatusSchema } from "./domain.js";

export const GmailCategorySchema = z.enum([
  "confirmation",
  "assessment",
  "interview",
  "rejection",
  "offer",
  "unknown",
]);
export type GmailCategory = z.infer<typeof GmailCategorySchema>;

export const GmailReviewSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("dismiss") }),
  /** Brings back a hidden message as it was before it was hidden. */
  z.object({ action: z.literal("restore") }),
  z.object({
    action: z.literal("link"),
    applicationId: z.string().min(1).nullable(),
    category: GmailCategorySchema,
  }),
]);
export type GmailReview = z.infer<typeof GmailReviewSchema>;

export const GmailMessageSchema = z.object({
  id: z.string(),
  sender: z.string(),
  subject: z.string(),
  snippet: z.string(),
  receivedAt: z.string(),
  threadId: z.string().regex(/^\d+$/),
  category: GmailCategorySchema,
  applicationId: z.string().nullable(),
  /** True once the user hid the message. Hidden messages never move an application. */
  hidden: z.boolean(),
});
export type GmailMessage = z.infer<typeof GmailMessageSchema>;

export const GmailFeedSchema = z.object({
  messages: z.array(GmailMessageSchema),
  applications: z.array(
    z.object({
      id: z.string(),
      company: z.string(),
      companyLogoUrl: z.string().nullable().optional(),
      postingUrl: z.string().url().optional(),
      title: z.string(),
      status: ApplicationStatusSchema,
    }),
  ),
});
export type GmailFeed = z.infer<typeof GmailFeedSchema>;
