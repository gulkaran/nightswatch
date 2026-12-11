import {
  type BoardTarget,
  BoardTargetSchema,
  CompanySourceIdSchema,
  SOURCE_REGISTRY,
  companyBoardToken,
} from "@nightswatch/shared";
import { z } from "zod";

/**
 * Starter boards inserted into the SQLite `boards` catalog on every boot.
 * Existing rows are never overwritten, so pausing or retiring a starter board sticks.
 */
export const STARTER_BOARDS: readonly BoardTarget[] = Object.freeze(
  z.array(BoardTargetSchema).parse([
    { source: "greenhouse", boardToken: "stripe", company: "Stripe" },
    { source: "greenhouse", boardToken: "anthropic", company: "Anthropic" },
    { source: "greenhouse", boardToken: "vercel", company: "Vercel" },
    { source: "greenhouse", boardToken: "figma", company: "Figma" },
    { source: "greenhouse", boardToken: "datadog", company: "Datadog" },
    { source: "greenhouse", boardToken: "cloudflare", company: "Cloudflare" },
    { source: "greenhouse", boardToken: "airtable", company: "Airtable" },
    { source: "greenhouse", boardToken: "coinbase", company: "Coinbase" },
    { source: "greenhouse", boardToken: "discord", company: "Discord" },
    { source: "greenhouse", boardToken: "brex", company: "Brex" },
    { source: "ashby", boardToken: "linear", company: "Linear" },
    { source: "ashby", boardToken: "notion", company: "Notion" },
    { source: "ashby", boardToken: "ramp", company: "Ramp" },
    { source: "ashby", boardToken: "openai", company: "OpenAI" },
    { source: "ashby", boardToken: "supabase", company: "Supabase" },
    { source: "ashby", boardToken: "posthog", company: "PostHog" },
    { source: "ashby", boardToken: "cursor", company: "Cursor" },
    { source: "ashby", boardToken: "replit", company: "Replit" },
    { source: "lever", boardToken: "palantir", company: "Palantir" },
    { source: "lever", boardToken: "spotify", company: "Spotify" },
    { source: "lever", boardToken: "zoox", company: "Zoox" },
    { source: "lever", boardToken: "wealthfront", company: "Wealthfront" },
    ...CompanySourceIdSchema.options.map((source) => ({
      source,
      boardToken: companyBoardToken(source),
      company: SOURCE_REGISTRY[source].label,
    })),
  ]),
);
