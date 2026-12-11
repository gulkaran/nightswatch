import { COMPANY_POLL_INTERVAL_MS, type CompanyJobUrl, type SourceAdapter } from "../client.js";

export const amazonAdapter: SourceAdapter = {
  source: "amazon",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  pollBoard: async () => {
    throw new Error("amazon adapter not implemented");
  },
  fetchPosting: async () => {
    throw new Error("amazon adapter not implemented");
  },
};

export const amazonJobUrl: CompanyJobUrl = {
  hosts: new Set(["www.amazon.jobs"]),
  externalIdFromUrl: () => null,
};
