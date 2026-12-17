import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const version = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function nextTag(request, tags) {
  if (version.test(request)) return `v${request}`;
  const index = ["major", "minor", "patch"].indexOf(request);
  if (index === -1) throw new Error("Expected X.Y.Z, major, minor or patch");
  let latest = [0n, 0n, 0n];
  for (const tag of tags) {
    if (!tag.startsWith("v") || !version.test(tag.slice(1))) continue;
    const parts = tag.slice(1).split(".").map(BigInt);
    const first = parts.findIndex((part, i) => part !== latest[i]);
    if (first !== -1 && parts[first] > latest[first]) latest = parts;
  }
  latest[index]++;
  latest.fill(0n, index + 1);
  return `v${latest.join(".")}`;
}

function release() {
  const args = process.argv.slice(2);
  if (args[0] === "--") args.shift();
  const { values, positionals } = parseArgs({
    args,
    options: { "dry-run": { type: "boolean" }, "allow-branch": { type: "boolean" } },
    allowPositionals: true,
  });
  const dryRun = values["dry-run"];
  if (positionals.length > 1 || (!dryRun && !positionals.length)) {
    throw new Error(
      "Usage: pnpm run release -- <version|patch|minor|major> [--dry-run] [--allow-branch]",
    );
  }
  function checkTree() {
    if (git("status", "--porcelain")) throw new Error("Working tree must be clean");
    if (!values["allow-branch"] && git("branch", "--show-current") !== "main") {
      throw new Error("Release from main or pass --allow-branch");
    }
  }
  checkTree();
  const head = git("rev-parse", "HEAD");
  const local = git("tag", "--list").split("\n");
  const remote = git("ls-remote", "--tags", "--refs", "origin")
    .split("\n")
    .map((line) => line.split("refs/tags/")[1])
    .filter(Boolean);
  const tags = new Set([...local, ...remote]);
  const tag = nextTag(positionals[0] ?? "patch", tags);
  if (tags.has(tag)) throw new Error(`${tag} already exists`);
  console.log(`${dryRun ? "Dry run" : "Release"}: ${tag} at ${head}`);
  for (const script of ["typecheck", "lint", "test", "build"]) {
    console.log(`pnpm run ${script}`);
    if (!dryRun) execFileSync("pnpm", ["run", script], { stdio: "inherit" });
  }
  console.log(`git tag -a ${tag} -m ${tag} ${head}\ngit push origin refs/tags/${tag}`);
  if (dryRun) return;
  checkTree();
  if (git("rev-parse", "HEAD") !== head) throw new Error("HEAD changed during verification");
  git("tag", "-a", tag, "-m", tag, head);
  git("push", "origin", `refs/tags/${tag}`);
}

if (import.meta.main) {
  try {
    release();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
