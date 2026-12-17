import { spawnSync } from "node:child_process";
import type { UpdateState } from "@nightswatch/shared";
import type { AppUpdater } from "electron-updater";

export function signedBuild(packaged: boolean, executable: string) {
  if (!packaged || process.platform !== "darwin") return false;
  try {
    const details = spawnSync("/usr/bin/codesign", ["-dv", "--verbose=2", executable], {
      stdio: "pipe",
    });
    return details.status === 0 && details.stderr.includes("Developer ID Application:");
  } catch {
    return false;
  }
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
