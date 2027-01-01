import { setTimeout as delay } from "node:timers/promises";
import type { SourceId } from "@nightswatch/shared";

export interface DomainRatePolicy {
  readonly maxRps: number;
  readonly minRps: number;
  readonly initialRps: number;
  readonly burst: number;
}

const DEFAULT_POLICY: DomainRatePolicy = {
  maxRps: 4,
  minRps: 0.5,
  initialRps: 3,
  burst: 4,
};

/** Empirically calibrated per-domain ceilings for single-IP local polling. */
const SOURCE_POLICIES: Partial<Record<SourceId, DomainRatePolicy>> = {
  greenhouse: { maxRps: 3.0, minRps: 0.5, initialRps: 2.8, burst: 4 },
  ashby: { maxRps: 25, minRps: 2, initialRps: 20, burst: 16 },
  lever: { maxRps: 3.5, minRps: 0.5, initialRps: 3.0, burst: 4 },
  workable: { maxRps: 0.6, minRps: 0.15, initialRps: 0.4, burst: 1 },
  rippling: { maxRps: 3.5, minRps: 0.5, initialRps: 3.0, burst: 4 },
  gem: { maxRps: 4.0, minRps: 0.5, initialRps: 3.5, burst: 4 },
  smartrecruiters: { maxRps: 6.0, minRps: 1.0, initialRps: 5.0, burst: 6 },
  workday: { maxRps: 0.9, minRps: 0.15, initialRps: 0.6, burst: 1 },
  oracle: { maxRps: 2.5, minRps: 0.3, initialRps: 2.0, burst: 3 },
  icims: { maxRps: 2.0, minRps: 0.3, initialRps: 1.5, burst: 2 },
  jobvite: { maxRps: 2.5, minRps: 0.5, initialRps: 2.0, burst: 3 },
  jazzhr: { maxRps: 3.0, minRps: 0.5, initialRps: 2.5, burst: 3 },
  bamboohr: { maxRps: 3.0, minRps: 0.5, initialRps: 2.5, burst: 3 },
  breezyhr: { maxRps: 5.0, minRps: 0.5, initialRps: 4.0, burst: 4 },
  pinpoint: { maxRps: 3.0, minRps: 0.5, initialRps: 2.5, burst: 3 },
  dover: { maxRps: 4.0, minRps: 0.5, initialRps: 3.0, burst: 4 },
  yc: { maxRps: 2.5, minRps: 0.5, initialRps: 2.0, burst: 3 },
};

const MIN_THROTTLE_PAUSE_MS = 15_000;
const MAX_THROTTLE_PAUSE_MS = 24 * 60 * 60_000;
const MAX_INLINE_PAUSE_MS = 20_000;
const RECOVERY_WINDOW_MS = 5 * 60_000;
const CIRCUIT_FAILURE_THRESHOLD = 5;
const CANARY_INTERVAL_MS = 15 * 60_000;

export class DomainRateLimitPausedError extends Error {
  readonly domain: string;
  readonly retryAfterMs: number;

  constructor(domain: string, retryAfterMs: number) {
    super(`Rate limit domain ${domain} is paused for ${Math.ceil(retryAfterMs / 1000)}s`);
    this.name = "DomainRateLimitPausedError";
    this.domain = domain;
    this.retryAfterMs = retryAfterMs;
  }
}

export function rateLimitDomainFor(source: SourceId, boardToken: string): string {
  const token = boardToken.trim().toLowerCase();
  if (source === "oracle") {
    const host = token.split("/")[0] ?? "default";
    return `oracle:${host}`;
  }
  if (
    source === "bamboohr" ||
    source === "breezyhr" ||
    source === "pinpoint" ||
    source === "jazzhr" ||
    source === "icims"
  ) {
    const host = token.split("/")[0] ?? "default";
    return `${source}:${host}`;
  }
  return source;
}

export function policyForDomain(domain: string): DomainRatePolicy {
  const source = domain.split(":")[0] as SourceId;
  return SOURCE_POLICIES[source] ?? DEFAULT_POLICY;
}

interface DomainBucket {
  readonly policy: DomainRatePolicy;
  rps: number;
  nextSlotMs: number;
  pausedUntilMs: number;
  lastThrottleMs: number;
  lastRampMs: number;
}

interface SourceCircuit {
  failedBoards: Set<string>;
  openedAtMs: number | null;
  nextCanaryAtMs: number;
  canaryInFlight: boolean;
}

export interface RateLimiterOptions {
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * Coordinates per-domain AIMD pacing and per-source network outage canary circuits across
 * concurrent board workers within one Node process.
 */
export class DomainRateLimiter {
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly buckets = new Map<string, DomainBucket>();
  private readonly circuits = new Map<SourceId, SourceCircuit>();

  constructor(options: RateLimiterOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.sleep =
      options.sleep ??
      (async (ms, signal) => {
        if (ms <= 0) return;
        await delay(ms, undefined, { signal });
      });
  }

  private bucket(domain: string): DomainBucket {
    let entry = this.buckets.get(domain);
    if (!entry) {
      const policy = policyForDomain(domain);
      entry = {
        policy,
        rps: policy.initialRps,
        nextSlotMs: 0,
        pausedUntilMs: 0,
        lastThrottleMs: 0,
        lastRampMs: this.now(),
      };
      this.buckets.set(domain, entry);
    }
    return entry;
  }

  private circuit(source: SourceId): SourceCircuit {
    let entry = this.circuits.get(source);
    if (!entry) {
      entry = {
        failedBoards: new Set(),
        openedAtMs: null,
        nextCanaryAtMs: 0,
        canaryInFlight: false,
      };
      this.circuits.set(source, entry);
    }
    return entry;
  }

  async acquire(domain: string, signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    const b = this.bucket(domain);
    const now = this.now();
    const pauseRemainingMs = b.pausedUntilMs - now;
    if (pauseRemainingMs > MAX_INLINE_PAUSE_MS) {
      throw new DomainRateLimitPausedError(domain, pauseRemainingMs);
    }
    const spacingMs = 1000 / b.rps;
    const minBurstStart = now - (b.policy.burst - 1) * spacingMs;
    const earliest = Math.max(b.nextSlotMs, b.pausedUntilMs, minBurstStart);
    b.nextSlotMs = earliest + spacingMs;
    const waitMs = Math.max(0, earliest - now);
    if (waitMs > 0) {
      await this.sleep(waitMs, signal);
    }
  }

  /** Halves the domain's refill rate and pauses all callers sharing that rate-limit bucket. */
  recordThrottle(domain: string, retryAfterMs: number | null): void {
    const b = this.bucket(domain);
    const now = this.now();
    const pauseMs = Math.min(
      MAX_THROTTLE_PAUSE_MS,
      Math.max(MIN_THROTTLE_PAUSE_MS, retryAfterMs !== null && retryAfterMs > 0 ? retryAfterMs : 0),
    );
    b.pausedUntilMs = Math.max(b.pausedUntilMs, now + pauseMs);
    b.nextSlotMs = Math.max(b.nextSlotMs, b.pausedUntilMs);
    // Avoid compounding multiplicative drops from concurrent requests in the same 1s wave.
    if (now - b.lastThrottleMs >= 1_000) {
      b.rps = Math.max(b.policy.minRps, b.rps * 0.5);
      b.lastThrottleMs = now;
    }
    b.lastRampMs = now;
  }

  /** Gently ramps the domain's rate back up after clean sustained operation. */
  recordSuccess(domain: string, source?: SourceId): void {
    const b = this.bucket(domain);
    const now = this.now();
    if (now - b.lastRampMs >= RECOVERY_WINDOW_MS && b.rps < b.policy.maxRps) {
      b.rps = Math.min(b.policy.maxRps, b.rps * 1.1);
      b.lastRampMs = now;
    }
    if (source) {
      const c = this.circuits.get(source);
      if (c) {
        c.failedBoards.clear();
        c.openedAtMs = null;
        c.nextCanaryAtMs = 0;
        c.canaryInFlight = false;
      }
    }
  }

  /** Records a transport/DNS failure (no HTTP response) for a distinct board on `source`. */
  recordNetworkFailure(source: SourceId, boardKey: string): void {
    const c = this.circuit(source);
    const now = this.now();
    c.canaryInFlight = false;
    c.failedBoards.add(boardKey);
    if (c.openedAtMs === null && c.failedBoards.size >= CIRCUIT_FAILURE_THRESHOLD) {
      c.openedAtMs = now;
      c.nextCanaryAtMs = now + CANARY_INTERVAL_MS;
    } else if (c.openedAtMs !== null) {
      c.nextCanaryAtMs = now + CANARY_INTERVAL_MS;
    }
  }

  /** Any HTTP response (even 404/429) proves the provider's network/DNS is reachable. */
  recordReachable(source: SourceId): void {
    const c = this.circuits.get(source);
    if (!c) return;
    c.failedBoards.clear();
    c.openedAtMs = null;
    c.nextCanaryAtMs = 0;
    c.canaryInFlight = false;
  }

  /**
   * Returns whether a board on `source` may run now. While a source's canary circuit is open,
   * only one probe board is admitted every 15 minutes so platform-wide DNS/network outages
   * (such as iCIMS) do not hammer thousands of dead hosts.
   */
  allowSourceBoard(source: SourceId): "allow" | "canary" | "skip" {
    const c = this.circuits.get(source);
    if (!c || c.openedAtMs === null) return "allow";
    const now = this.now();
    if (!c.canaryInFlight && now >= c.nextCanaryAtMs) {
      c.canaryInFlight = true;
      return "canary";
    }
    return "skip";
  }

  isSourceCircuitOpen(source: SourceId): boolean {
    return this.circuits.get(source)?.openedAtMs !== null && this.circuits.has(source);
  }

  canAdmitSource(source: SourceId): boolean {
    if (this.getDomainPauseRemainingMs(source) > 0) {
      return false;
    }
    const c = this.circuits.get(source);
    if (!c || c.openedAtMs === null) return true;
    return !c.canaryInFlight && this.now() >= c.nextCanaryAtMs;
  }

  getDomainRate(domain: string): number {
    return this.bucket(domain).rps;
  }

  getDomainPauseRemainingMs(domain: string): number {
    const b = this.buckets.get(domain);
    if (!b) return 0;
    return Math.max(0, b.pausedUntilMs - this.now());
  }

  isDomainLongPaused(domain: string): boolean {
    return this.getDomainPauseRemainingMs(domain) > MAX_INLINE_PAUSE_MS;
  }
}

export const defaultRateLimiter = new DomainRateLimiter();
