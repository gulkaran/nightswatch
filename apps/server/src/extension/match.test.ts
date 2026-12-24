import { expect, it } from "vitest";
import { insertPostingWithDescription } from "../db/posting-storage.js";
import { openTestDatabase } from "../db/test-db.js";
import { matchTab } from "./match.js";

it.each(["acme.fa.oraclecloud.com/cx_1:2620116", "2620116"])(
  "matches Oracle site aliases only on the same host and requisition (%s)",
  async (externalId) => {
    const handle = openTestDatabase();
    try {
      const base = "https://acme.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites";
      insertPostingWithDescription(
        handle.db,
        {
          id: "job",
          source: "oracle",
          externalId,
          company: "Acme",
          title: "Engineer",
          location: "Remote",
          remotePolicy: "remote",
          url: `${base}/CX_1/job/2620116`,
          filterVerdict: "passed",
          keywordSpansJson: "[]",
          discoveredAt: "2026-12-11T00:00:00.000Z",
        },
        "Build software",
      );
      const match = async (url: string) => (await matchTab(handle.db, "", [url])).match;
      const redirect = `${base}/CX/job/2620116/apply/email`;
      expect(await match(redirect)).toBe("not_prepared");
      expect(await match(redirect.replace("acme", "other"))).toBe("unknown");
      expect(await match(redirect.replace("2620116", "2620117"))).toBe("unknown");
    } finally {
      handle.close();
    }
  },
);
