import {
  type AtsProvider,
  type BoardCatalogEntry,
  BoardCatalogEntrySchema,
} from "@nightswatch/shared";
import { z } from "zod";

const RAW_BUILT_IN_BOARDS: readonly BoardCatalogEntry[] = [
  // Greenhouse
  { ats: "greenhouse", boardToken: "stripe", company: "Stripe", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "anthropic", company: "Anthropic", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "vercel", company: "Vercel", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "figma", company: "Figma", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "datadog", company: "Datadog", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "cloudflare", company: "Cloudflare", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "airtable", company: "Airtable", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "coinbase", company: "Coinbase", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "discord", company: "Discord", companyLogoUrl: null },
  { ats: "greenhouse", boardToken: "brex", company: "Brex", companyLogoUrl: null },

  // Ashby
  { ats: "ashby", boardToken: "linear", company: "Linear", companyLogoUrl: null },
  { ats: "ashby", boardToken: "notion", company: "Notion", companyLogoUrl: null },
  { ats: "ashby", boardToken: "ramp", company: "Ramp", companyLogoUrl: null },
  { ats: "ashby", boardToken: "openai", company: "OpenAI", companyLogoUrl: null },
  { ats: "ashby", boardToken: "supabase", company: "Supabase", companyLogoUrl: null },
  { ats: "ashby", boardToken: "posthog", company: "PostHog", companyLogoUrl: null },
  { ats: "ashby", boardToken: "cursor", company: "Cursor", companyLogoUrl: null },
  { ats: "ashby", boardToken: "replit", company: "Replit", companyLogoUrl: null },

  // Lever
  { ats: "lever", boardToken: "palantir", company: "Palantir", companyLogoUrl: null },
  { ats: "lever", boardToken: "spotify", company: "Spotify", companyLogoUrl: null },
  { ats: "lever", boardToken: "zoox", company: "Zoox", companyLogoUrl: null },
  { ats: "lever", boardToken: "wealthfront", company: "Wealthfront", companyLogoUrl: null },
];

export const BUILT_IN_BOARD_CATALOG: readonly BoardCatalogEntry[] = Object.freeze(
  z
    .array(BoardCatalogEntrySchema)
    .parse(RAW_BUILT_IN_BOARDS)
    .map((entry) => Object.freeze(entry)),
);

const DEV_SEED_KEYS = new Set(["greenhouse:stripe", "ashby:linear", "lever:palantir"]);

export const DEV_SEED_BOARD_CATALOG: readonly BoardCatalogEntry[] = Object.freeze(
  BUILT_IN_BOARD_CATALOG.filter((entry) => DEV_SEED_KEYS.has(`${entry.ats}:${entry.boardToken}`)),
);

export function findCatalogEntry(
  ats: AtsProvider,
  boardToken: string,
): BoardCatalogEntry | undefined {
  const normalizedToken = boardToken.trim().toLowerCase();
  return BUILT_IN_BOARD_CATALOG.find(
    (entry) => entry.ats === ats && entry.boardToken.toLowerCase() === normalizedToken,
  );
}
