import { execFileSync } from "node:child_process";
import { copyFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const runtime = fileURLToPath(new URL("../release/runtime", import.meta.url));
const server = join(runtime, "server");
const require = createRequire(import.meta.url);
const node = require.resolve(
  process.arch === "arm64" ? "node-bin-darwin-arm64/bin/node" : "node-darwin-x64/bin/node",
);
rmSync(runtime, { recursive: true, force: true });
execFileSync(
  "pnpm",
  [
    "--filter",
    "@nightswatch/server",
    "--prod",
    "deploy",
    "--legacy",
    "--config.node-linker=hoisted",
    server,
  ],
  { stdio: "inherit" },
);
copyFileSync(node, join(runtime, "node"));
