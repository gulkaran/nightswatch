import { COMPANY_POLL_INTERVAL_MS, type CompanyJobUrl, type SourceAdapter } from "../client.js";

export const googleAdapter: SourceAdapter = {
  source: "google",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  pollBoard: async () => {
    throw new Error("google adapter not implemented");
  },
  fetchPosting: async () => {
    throw new Error("google adapter not implemented");
  },
};

export const googleJobUrl: CompanyJobUrl = {
  hosts: new Set(["www.google.com"]),
  externalIdFromUrl: () => null,
};
