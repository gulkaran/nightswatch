import { execFile } from "node:child_process";
import { createInterface } from "node:readline";
import type { CliProvider, UsagePlan } from "@nightswatch/shared";
import { z } from "zod";

type Windows = UsagePlan["windows"];

const percent = z.number().min(0).max(100);

function reset(value: string | number | null | undefined): string | null {
  const date = new Date(value ?? 0);
  return date.getTime() > 0 ? date.toISOString() : null;
}

function probe(provider: CliProvider, args: string[], requests: unknown[] = []): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      provider,
      args,
      { timeout: 6000, killSignal: "SIGKILL", maxBuffer: 256 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    child.stdin?.on("error", reject);
    const input = requests.map((request) => `${JSON.stringify(request)}\n`).join("");
    if (provider === "codex" && child.stdout) {
      // The app server cancels outstanding requests on EOF.
      createInterface({ input: child.stdout }).on("line", (line) => {
        try {
          if (JSON.parse(line).id === 2) child.stdin?.end();
        } catch {
          child.stdin?.end();
        }
      });
      child.stdin?.write(input);
    } else {
      child.stdin?.end(input);
    }
  });
}

const codexWindow = z.object({
  usedPercent: percent,
  windowDurationMins: z.number().nullish(),
  resetsAt: z.number().nullish(),
});

async function codex(): Promise<Windows> {
  const stdout = await probe(
    "codex",
    ["app-server"],
    [
      {
        id: 1,
        method: "initialize",
        params: { clientInfo: { name: "nightswatch", version: "1" } },
      },
      { method: "initialized", params: {} },
      { id: 2, method: "account/rateLimits/read", params: null },
    ],
  );
  const reply = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((entry) => entry.id === 2);
  const limits = z
    .object({
      primary: codexWindow.nullish(),
      secondary: codexWindow.nullish(),
      individualLimit: z.object({ remainingPercent: percent, resetsAt: z.number() }).nullish(),
    })
    .parse(reply?.result?.rateLimits);
  const windows: Windows = [];
  for (const bucket of [limits.primary, limits.secondary]) {
    if (!bucket) continue;
    const minutes = bucket.windowDurationMins ?? 0;
    windows.push({
      label:
        minutes >= 43200
          ? "Monthly"
          : minutes >= 10080
            ? "Weekly"
            : minutes === 300
              ? "5h"
              : "Session",
      remainingPercent: 100 - bucket.usedPercent,
      resetsAt: reset((bucket.resetsAt ?? 0) * 1000),
    });
  }
  if (limits.individualLimit) {
    windows.push({
      label: "Monthly credits",
      remainingPercent: limits.individualLimit.remainingPercent,
      resetsAt: reset(limits.individualLimit.resetsAt * 1000),
    });
  }
  return windows;
}

const claudeWindow = z.object({ utilization: percent.nullish(), resets_at: z.string().nullish() });

async function claude(): Promise<Windows> {
  const stdout = await probe(
    "claude",
    [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--no-session-persistence",
      "--safe-mode",
      "--strict-mcp-config",
      "--tools",
      "",
    ],
    [{ type: "control_request", request_id: "plan", request: { subtype: "get_usage" } }],
  );
  const reply = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .find((entry) => entry.type === "control_response" && entry.response?.request_id === "plan");
  const limits = z
    .object({
      five_hour: claudeWindow.nullish(),
      seven_day: claudeWindow.nullish(),
      model_scoped: z.array(claudeWindow.extend({ display_name: z.string() })).nullish(),
    })
    .parse(reply?.response.response?.rate_limits);
  const buckets = [
    { label: "5h", ...limits.five_hour },
    { label: "Weekly", ...limits.seven_day },
    ...(limits.model_scoped ?? []).map((item) => ({
      label: `${item.display_name} · Weekly`,
      ...item,
    })),
  ];
  return buckets.flatMap(({ label, utilization, resets_at }) =>
    utilization == null
      ? []
      : [{ label, remainingPercent: 100 - utilization, resetsAt: reset(resets_at) }],
  );
}

const agyGroup = z.object({
  name: z.string(),
  buckets: z.array(
    z.object({
      window: z.string(),
      remaining_fraction: z.number().min(0).max(1).optional(),
      reset_time: z.string().optional(),
    }),
  ),
});

async function agy(): Promise<Windows> {
  const stdout = await probe("agy", ["usage", "--json"]);
  const reply = z
    .object({
      status: z.literal("SUCCESS"),
      command: z.object({
        name: z.literal("usage"),
        data: z.object({ groups: z.array(agyGroup) }),
      }),
    })
    .parse(JSON.parse(stdout));
  return reply.command.data.groups.flatMap((group) => {
    const name = group.name.replace(/ models$/i, "").replace("Claude and GPT", "Claude/GPT");
    return group.buckets.flatMap((bucket) =>
      bucket.remaining_fraction === undefined
        ? []
        : [
            {
              label: `${name} · ${bucket.window === "weekly" ? "Weekly" : bucket.window}`,
              remainingPercent: Math.round(bucket.remaining_fraction * 100),
              resetsAt: reset(bucket.reset_time),
            },
          ],
    );
  });
}

const readers = { codex, claude, agy };

interface CacheEntry {
  expires: number;
  /** The newest probe, settled or in flight. */
  plan: Promise<UsagePlan>;
  /** The last probe that succeeded, served while a newer one runs or after one fails. */
  lastGood: UsagePlan | null;
}

const cache = new Map<CliProvider, CacheEntry>();

function refresh(provider: CliProvider): Promise<UsagePlan> {
  const entry: CacheEntry = {
    expires: Date.now() + 60_000,
    plan: Promise.resolve({ provider, windows: [] }),
    lastGood: cache.get(provider)?.lastGood ?? null,
  };
  entry.plan = readers[provider]().then(
    (windows) => {
      entry.lastGood = { provider, windows };
      return entry.lastGood;
    },
    () => entry.lastGood ?? { provider, windows: [] },
  );
  cache.set(provider, entry);
  return entry.plan;
}

/**
 * Reads each provider's plan windows, probing at most once a minute. An expired entry
 * answers with its last good reading while the next probe runs, and a failed probe keeps
 * that reading, so a slow or flaky CLI never blanks a provider that read fine before.
 */
export function readPlans(providers: CliProvider[]): Promise<UsagePlan[]> {
  return Promise.all(
    providers.map((provider) => {
      const cached = cache.get(provider);
      if (!cached) return refresh(provider);
      if (cached.expires > Date.now()) return cached.plan;
      const next = refresh(provider);
      return cached.lastGood ?? next;
    }),
  );
}
