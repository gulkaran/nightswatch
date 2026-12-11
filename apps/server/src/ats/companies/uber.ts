import { COMPANY_POLL_INTERVAL_MS, type CompanyJobUrl, type SourceAdapter } from "../client.js";

export const uberAdapter: SourceAdapter = {
  source: "uber",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  pollBoard: async () => {
    throw new Error("uber adapter not implemented");
  },
  fetchPosting: async () => {
    throw new Error("uber adapter not implemented");
  },
};

export const uberJobUrl: CompanyJobUrl = {
  hosts: new Set(["jobs.uber.com"]),
  externalIdFromUrl: () => null,
};
