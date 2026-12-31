import { describe, expect, it } from "vitest";
import { DomainRateLimiter, rateLimitDomainFor } from "./rate-limit.js";

describe("rateLimitDomainFor", () => {
  it("groups Workday boards by cluster shard and Oracle boards by host", () => {
    expect(rateLimitDomainFor("workday", "rbc.wd3.myworkdayjobs.com/RBCGLOBAL1")).toBe(
      "workday:wd3",
    );
    expect(rateLimitDomainFor("workday", "cibc.wd3.myworkdayjobs.com/search")).toBe("workday:wd3");
    expect(rateLimitDomainFor("workday", "ebay.wd5.myworkdayjobs.com/apply")).toBe("workday:wd5");
    expect(rateLimitDomainFor("oracle", "eeho.fa.us2.oraclecloud.com/CX_1")).toBe(
      "oracle:eeho.fa.us2.oraclecloud.com",
    );
    expect(rateLimitDomainFor("greenhouse", "stripe")).toBe("greenhouse");
    expect(rateLimitDomainFor("ashby", "openai")).toBe("ashby");
  });
});

describe("DomainRateLimiter", () => {
  it("halves rate and enforces a 15s floor on Retry-After: 0, then ramps back after 5 clean minutes", () => {
    let clock = 1_000_000;
    const sleeps: number[] = [];
    const limiter = new DomainRateLimiter({
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    const initial = limiter.getDomainRate("greenhouse");
    limiter.recordThrottle("greenhouse", 0);
    expect(limiter.getDomainRate("greenhouse")).toBeCloseTo(initial * 0.5);
    expect(limiter.getDomainPauseRemainingMs("greenhouse")).toBe(15_000);

    clock += 15_000 + 5 * 60_000;
    limiter.recordSuccess("greenhouse", "greenhouse");
    expect(limiter.getDomainRate("greenhouse")).toBeGreaterThan(initial * 0.5);
  });

  it("opens a canary circuit after 5 distinct network failures and allows one probe every 15 minutes", () => {
    let clock = 10_000;
    const limiter = new DomainRateLimiter({ now: () => clock, sleep: async () => {} });

    for (let i = 0; i < 4; i++) {
      limiter.recordNetworkFailure("icims", `board-${i}`);
      expect(limiter.allowSourceBoard("icims")).toBe("allow");
    }

    limiter.recordNetworkFailure("icims", "board-4");
    expect(limiter.isSourceCircuitOpen("icims")).toBe(true);
    expect(limiter.allowSourceBoard("icims")).toBe("skip");

    clock += 15 * 60_000;
    expect(limiter.allowSourceBoard("icims")).toBe("canary");
    expect(limiter.allowSourceBoard("icims")).toBe("skip");

    limiter.recordReachable("icims");
    expect(limiter.isSourceCircuitOpen("icims")).toBe(false);
    expect(limiter.allowSourceBoard("icims")).toBe("allow");
  });
});
