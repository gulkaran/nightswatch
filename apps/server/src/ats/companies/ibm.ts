import { COMPANY_POLL_INTERVAL_MS, type CompanyJobUrl, type SourceAdapter } from "../client.js";

export const ibmAdapter: SourceAdapter = {
  source: "ibm",
  maxConcurrentBoards: 1,
  boardTimeoutMs: 10 * 60_000,
  pollIntervalMs: COMPANY_POLL_INTERVAL_MS,
  pollBoard: async () => {
    throw new Error("ibm adapter not implemented");
  },
  fetchPosting: async () => {
    throw new Error("ibm adapter not implemented");
  },
};

export const ibmJobUrl: CompanyJobUrl = {
  hosts: new Set(["careers.ibm.com"]),
  externalIdFromUrl: () => null,
};
