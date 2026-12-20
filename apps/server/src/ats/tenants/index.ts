import type { NormalizedAtsPosting } from "@nightswatch/shared";
import type { SourceAdapter } from "../client.js";
import { bamboohrAdapter } from "./bamboohr.js";
import { breezyhrAdapter } from "./breezyhr.js";
import type { TenantAdapter } from "./contract.js";
import { doverAdapter } from "./dover.js";
import { gemAdapter } from "./gem.js";
import { icimsAdapter } from "./icims.js";
import { jazzhrAdapter, jobviteAdapter } from "./linked.js";
import { oracleAdapter } from "./oracle.js";
import { pinpointAdapter } from "./pinpoint.js";
import { ripplingAdapter } from "./rippling.js";
import { smartrecruitersAdapter } from "./smartrecruiters.js";
import { workableAdapter } from "./workable.js";
import { workdayAdapter } from "./workday.js";
import { ycAdapter } from "./yc.js";

export const TENANTS = {
  workable: workableAdapter,
  rippling: ripplingAdapter,
  gem: gemAdapter,
  smartrecruiters: smartrecruitersAdapter,
  workday: workdayAdapter,
  oracle: oracleAdapter,
  icims: icimsAdapter,
  jobvite: jobviteAdapter,
  jazzhr: jazzhrAdapter,
  bamboohr: bamboohrAdapter,
  breezyhr: breezyhrAdapter,
  pinpoint: pinpointAdapter,
  dover: doverAdapter,
  yc: ycAdapter,
};

export function mapTenants<T>(map: (adapter: TenantAdapter) => T) {
  return Object.fromEntries(
    Object.entries(TENANTS).map(([source, adapter]) => [source, map(adapter)]),
  ) as Record<keyof typeof TENANTS, T>;
}

export function tenantSource(adapter: TenantAdapter): SourceAdapter {
  const key = (token: string, id: string) => `${token.toLowerCase()}:${id}`;
  function scoped(token: string, posting: NormalizedAtsPosting) {
    return { ...posting, externalId: key(token, posting.externalId) };
  }
  return {
    ...adapter,
    async fetchPosting(params, options) {
      return scoped(params.boardToken, await adapter.fetchPosting(params, options));
    },
    async pollBoard(board, context) {
      const qualify = (id: string) => key(board.boardToken, id);
      const outcome = await adapter.pollBoard(board, {
        ...context,
        seenExternalIds: { has: (id) => context.seenExternalIds.has(qualify(id)) },
      });
      return {
        postings: outcome.postings.map((posting) => scoped(board.boardToken, posting)),
        seenExternalIds: outcome.seenExternalIds.map(qualify),
        seenPublishedAt: new Map(
          [...outcome.seenPublishedAt].map(([id, publishedAt]) => [qualify(id), publishedAt]),
        ),
        unreadableExternalIds: outcome.unreadableExternalIds.map(qualify),
        completedCleanly: outcome.completedCleanly,
      };
    },
  };
}
