import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { nextTag } from "./release.mjs";

test("bumps the highest stable tag numerically", () => {
  const tags = ["v1.10.5", "v1.9.9", "v2.0.0-beta", "other"];
  assert.equal(nextTag("patch", tags), "v1.10.6");
  assert.equal(nextTag("minor", tags), "v1.11.0");
  assert.equal(nextTag("major", tags), "v2.0.0");
  assert.equal(nextTag("patch", []), "v0.0.1");
  assert.equal(nextTag("1.2.3", tags), "v1.2.3");
  for (const bad of ["01.2.3", "1.2", "1.2.3-beta", "latest"]) {
    assert.throws(() => nextTag(bad, tags));
  }
});

test("release guards and annotated tag push against a local origin", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "release-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "topic");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.org");
  git("init", "-q", "--bare", ".git/origin");
  git("remote", "add", "origin", join(cwd, ".git/origin"));
  writeFileSync(join(cwd, "pnpm"), '#!/bin/sh\necho "$@" >> .git/checks\n', { mode: 0o755 });
  git("add", "pnpm");
  git("commit", "-qm", "initial");
  git("tag", "v1.0.0");
  git("push", "-q", "origin", "v1.0.0");
  git("tag", "-d", "v1.0.0");
  git("tag", "v0.1.0");
  const run = (...args) =>
    spawnSync(process.execPath, [join(import.meta.dirname, "release.mjs"), "--", ...args], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, PATH: `${cwd}:${process.env.PATH}` },
    });
  assert.equal(run("patch").status, 1);
  const preview = run("--dry-run", "--allow-branch");
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /git push origin refs\/tags\/v1\.0\.1/);
  assert.equal(git("tag"), "v0.1.0");
  git("branch", "-m", "main");
  assert.equal(run("1.0.0").status, 1);
  assert.equal(run("0.1.0").status, 1);
  const result = run("patch");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(join(cwd, ".git/checks"), "utf8"),
    "run typecheck\nrun lint\nrun test\nrun build\n",
  );
  assert.equal(git("--git-dir=.git/origin", "cat-file", "-t", "v1.0.1"), "tag");
  writeFileSync(join(cwd, "dirty"), "change");
  assert.equal(run("minor").status, 1);
});
