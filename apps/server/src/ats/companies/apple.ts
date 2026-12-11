import { COMPANY_POLL_INTERVAL_MS, type CompanyJobUrl, type SourceAdapter } from "../client.js";

export const appleAdapter: SourceAdapter = {
  source: "apple",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  pollBoard: async () => {
    throw new Error("apple adapter not implemented");
  },
  fetchPosting: async () => {
    throw new Error("apple adapter not implemented");
  },
};

export const appleJobUrl: CompanyJobUrl = {
  hosts: new Set(["jobs.apple.com"]),
  externalIdFromUrl: () => null,
};
