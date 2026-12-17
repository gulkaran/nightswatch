import { spawnSync } from "node:child_process";
import type { UpdateState } from "@nightswatch/shared";
import type { AppUpdater } from "electron-updater";
import { gt, prerelease, valid } from "semver";
import { z } from "zod";

export function updateMode(packaged: boolean, executable: string) {
  if (!packaged || process.platform !== "darwin") return "disabled";
  const { status, stderr } = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=2", executable]);
  return status === 0 && stderr.includes("Developer ID Application:") ? "signed" : "github";
}

type Updater = Pick<AppUpdater, "checkForUpdates" | "quitAndInstall" | "autoInstallOnAppQuit"> & {
  on(event: "error" | "update-not-available" | "update-available", listener: () => void): void;
  on(event: "download-progress", listener: (progress: { percent: number }) => void): void;
  on(event: "update-downloaded", listener: (release: { version: string }) => void): void;
};

export function createUpdates(
  updater: Updater | undefined,
  publish: (state: UpdateState) => void,
  stop: () => Promise<void> | undefined,
) {
  let state: UpdateState = { kind: updater ? "idle" : "disabled" };
  let installing = false;
  function set(next: UpdateState) {
    state = next;
    publish(next);
  }
  function fail() {
    installing = false;
    set({ kind: "error", message: "Update failed. Nightswatch will retry automatically." });
  }
  if (updater) {
    updater.autoInstallOnAppQuit = false;
    updater.on("error", fail);
    updater.on("update-not-available", () => set({ kind: "idle" }));
    updater.on("update-available", () => set({ kind: "downloading", percent: 0 }));
    updater.on("download-progress", ({ percent }) =>
      set({ kind: "downloading", percent: Math.min(100, Math.max(0, Math.round(percent))) }),
    );
    updater.on("update-downloaded", ({ version }) => set({ kind: "ready", version }));
  }
  return {
    state: () => state,
    async check() {
      if (!updater || (state.kind !== "idle" && state.kind !== "error")) return;
      set({ kind: "checking" });
      try {
        const result = await updater.checkForUpdates();
        await result?.downloadPromise;
        if (!result) set({ kind: "idle" });
      } catch {
        fail();
      }
    },
    async install() {
      if (!updater || state.kind !== "ready" || installing) return;
      installing = true;
      try {
        await stop();
        updater.quitAndInstall();
      } catch {
        fail();
      }
    },
  };
}

const releaseSchema = z.object({
  tag_name: z.string(),
  draft: z.boolean().optional(),
  prerelease: z.boolean().optional(),
  assets: z.array(z.object({ browser_download_url: z.string() })).default([]),
});

export function githubUpdate(input: unknown, current: string) {
  const release = releaseSchema.parse(input);
  const tag = release.tag_name;
  const version = valid(tag);
  if (
    release.draft ||
    release.prerelease ||
    !version ||
    prerelease(version) ||
    !gt(version, current)
  )
    return;
  const releases = "https://github.com/gulkaran/nightswatch/releases";
  const prefix = `${releases}/download/${encodeURIComponent(tag)}/`;
  const dmg = release.assets.find(
    ({ browser_download_url: url }) =>
      url.startsWith(prefix) && /^[\w.-]+\.dmg$/i.test(url.slice(prefix.length)),
  );
  return {
    version,
    url: dmg?.browser_download_url ?? `${releases}/tag/${encodeURIComponent(tag)}`,
  };
}

export function createGithubUpdates(
  current: string,
  publish: (state: UpdateState) => void,
  open: (url: string) => Promise<void>,
) {
  let state: UpdateState = { kind: "idle" };
  let available: ReturnType<typeof githubUpdate>;
  let checking = false;
  return {
    state: () => state,
    async check() {
      if (checking) return;
      checking = true;
      try {
        const response = await fetch(
          "https://api.github.com/repos/gulkaran/nightswatch/releases/latest",
          { signal: AbortSignal.timeout(15000) },
        );
        if (!response.ok) throw new Error(response.statusText);
        available = githubUpdate(await response.json(), current);
        state = available ? { kind: "available", version: available.version } : { kind: "idle" };
      } catch {
        if (available) return;
        state = { kind: "error", message: "Could not check GitHub for updates." };
      } finally {
        checking = false;
      }
      publish(state);
    },
    async install() {
      if (available) await open(available.url);
    },
  };
}
