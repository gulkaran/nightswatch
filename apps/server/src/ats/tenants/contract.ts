import type { AtsSourceId } from "@nightswatch/shared";
import type { PostingLocation } from "../../boards/north-america.js";
import type { AtsFetchOptions, SourceAdapter } from "../client.js";
import type { CrawlPattern } from "../harvest/commoncrawl.js";

export interface TenantAdapter extends SourceAdapter {
  readonly source: AtsSourceId;
  readonly crawlPatterns: readonly CrawlPattern[];
  parseUrl(url: URL): { boardToken: string; externalId: string | null } | null;
  resolveCompany?(boardToken: string, options: AtsFetchOptions): Promise<string | null>;
  probeListing(
    boardToken: string,
    options: AtsFetchOptions,
  ): Promise<{
    listedCompany: string | null;
    postings: PostingLocation[];
  }>;
}
