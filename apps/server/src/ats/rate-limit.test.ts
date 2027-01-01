import { describe, expect, it } from "vitest";
import { DomainRateLimitPausedError, DomainRateLimiter, rateLimitDomainFor } from "./rate-limit.js";

describe("rateLimitDomainFor", () => {
  it("shares one bucket across Workday shards and groups Oracle boards by host", () => {
    expect(rateLimitDomainFor("workday", "rbc.wd3.myworkdayjobs.com/RBCGLOBAL1")).toBe("workday");
    expect(rateLimitDomainFor("workday", "cibc.wd3.myworkdayjobs.com/search")).toBe("workday");
    expect(rateLimitDomainFor("workday", "ebay.wd5.myworkdayjobs.com/apply")).toBe("workday");
    expect(rateLimitDomainFor("workday", "toyota.wd503.myworkdayjobs.com/search")).toBe("workday");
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

  it("honors multi-hour Retry-After headers up to 24h and blocks source admission until the pause nears expiry", async () => {
    let clock = 1_000_000;
    let sleptMs = 0;
    const limiter = new DomainRateLimiter({
      now: () => clock,
      sleep: async (ms) => {
        sleptMs += ms;
        clock += ms;
      },
    });

    limiter.recordThrottle("workable", 24 * 60 * 60_000);
    expect(limiter.getDomainPauseRemainingMs("workable")).toBe(24 * 60 * 60_000);
    expect(limiter.canAdmitSource("workable")).toBe(false);
    await expect(limiter.acquire("workable")).rejects.toBeInstanceOf(DomainRateLimitPausedError);
    expect(sleptMs).toBe(0);

    clock += 24 * 60 * 60_000 - 10_000;
    expect(limiter.canAdmitSource("workable")).toBe(false);

    clock += 10_000;
    expect(limiter.canAdmitSource("workable")).toBe(true);
    await limiter.acquire("workable");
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
