import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CliProvider } from "@nightswatch/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

let bin: string;

beforeEach(() => {
  vi.resetModules();
  bin = mkdtempSync(join(tmpdir(), "nightswatch-plans-"));
  vi.stubEnv("PATH", bin);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(bin, { recursive: true, force: true });
});

function cli(provider: CliProvider, source: string) {
  writeFileSync(join(bin, provider), `#!${process.execPath}\n${source}`, { mode: 0o755 });
}

it("reads remaining balances and reset times through each CLI without a model prompt", async () => {
  const { readPlans } = await import("./plans.js");
  cli(
    "codex",
    `
    if (process.argv[2] !== "app-server") process.exit(1);
    require("node:readline").createInterface({input:process.stdin}).on("line", line => {
      const req = JSON.parse(line);
      if (req.method === "initialize") console.log('{"id":1}');
      else if (req.method === "account/rateLimits/read") console.log(JSON.stringify({
        id:req.id, result:{rateLimits:{
          primary:{usedPercent:40, windowDurationMins:10080, resetsAt:1893456000},
          secondary:null
        }}
      }));
      else if (req.method !== "initialized") process.exit(1);
    });
  `,
  );
  cli(
    "claude",
    `
    const request = JSON.parse(require("node:fs").readFileSync(0,"utf8"));
    if (request.type !== "control_request" || request.request.subtype !== "get_usage") process.exit(1);
    console.log('{"type":"system"}');
    console.log(JSON.stringify({type:"control_response", response:{
      request_id:request.request_id, response:{rate_limits:{
        five_hour:{utilization:100, resets_at:"2030-01-01T00:00:00Z"},
        seven_day:{utilization:25},
        model_scoped:[{display_name:"Opus", utilization:0}]
      }}
    }}));
  `,
  );
  cli(
    "agy",
    `
    if (process.argv.slice(2).join(" ") !== "usage --json") process.exit(1);
    console.log(JSON.stringify({status:"SUCCESS", command:{name:"usage", data:{groups:[
      {name:"Gemini Models", buckets:[
        {window:"weekly", remaining_fraction:0.38987, reset_time:"2030-01-01T00:00:00Z"},
        {window:"5h", remaining_fraction:1, reset_time:"1970-01-01T00:00:00Z"}
      ]},
      {name:"Claude and GPT models", buckets:[{window:"5h", remaining_fraction:0}]}
    ]}}}));
  `,
  );

  const resetsAt = "2030-01-01T00:00:00.000Z";
  expect(await readPlans(["codex", "claude", "agy"])).toEqual([
    { provider: "codex", windows: [{ label: "Weekly", remainingPercent: 60, resetsAt }] },
    {
      provider: "claude",
      windows: [
        { label: "5h", remainingPercent: 0, resetsAt },
        { label: "Weekly", remainingPercent: 75, resetsAt: null },
        { label: "Opus · Weekly", remainingPercent: 100, resetsAt: null },
      ],
    },
    {
      provider: "agy",
      windows: [
        { label: "Gemini · Weekly", remainingPercent: 39, resetsAt },
        { label: "Gemini · 5h", remainingPercent: 100, resetsAt: null },
        { label: "Claude/GPT · 5h", remainingPercent: 0, resetsAt: null },
      ],
    },
  ]);
});

it("isolates missing and malformed providers and shares probes across requests", async () => {
  const { readPlans } = await import("./plans.js");
  const calls = join(bin, "calls");
  cli(
    "agy",
    `
    require("node:fs").appendFileSync(${JSON.stringify(calls)}, "usage");
    console.log(JSON.stringify({status:"SUCCESS",command:{name:"usage",data:{
      groups:[{name:"Gemini",buckets:[{window:"5h", remaining_fraction:0.5}]}]
    }}}));
  `,
  );
  cli("claude", 'console.log("private error")');
  const [plans, follower] = await Promise.all([
    readPlans(["codex", "claude", "agy"]),
    readPlans(["agy"]),
  ]);
  expect(plans).toEqual([
    { provider: "codex", windows: [] },
    { provider: "claude", windows: [] },
    { provider: "agy", windows: [{ label: "Gemini · 5h", remainingPercent: 50, resetsAt: null }] },
  ]);
  expect(follower).toEqual([plans[2]]);
  expect(await readPlans(["agy"])).toEqual([plans[2]]);
  expect(readFileSync(calls, "utf8")).toBe("usage");
});

it("keeps the last good reading while refreshing and after a probe fails", async () => {
  const { readPlans } = await import("./plans.js");
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const good = {
    provider: "agy",
    windows: [{ label: "Gemini · 5h", remainingPercent: 50, resetsAt: null }],
  };
  cli(
    "agy",
    `console.log(JSON.stringify({status:"SUCCESS",command:{name:"usage",data:{
      groups:[{name:"Gemini",buckets:[{window:"5h", remaining_fraction:0.5}]}]
    }}}));`,
  );
  expect(await readPlans(["agy"])).toEqual([good]);

  cli("agy", "process.exit(1)");
  now.mockReturnValue(1_000_000 + 61_000);
  expect(await readPlans(["agy"])).toEqual([good]);
  expect(await readPlans(["agy"])).toEqual([good]);
  now.mockRestore();
});
