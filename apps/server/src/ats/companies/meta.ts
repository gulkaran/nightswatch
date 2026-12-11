import { COMPANY_POLL_INTERVAL_MS, type CompanyJobUrl, type SourceAdapter } from "../client.js";

export const metaAdapter: SourceAdapter = {
  source: "meta",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  pollBoard: async () => {
    throw new Error("meta adapter not implemented");
  },
  fetchPosting: async () => {
    throw new Error("meta adapter not implemented");
  },
};

export const metaJobUrl: CompanyJobUrl = {
  hosts: new Set(["www.metacareers.com"]),
  externalIdFromUrl: () => null,
};
