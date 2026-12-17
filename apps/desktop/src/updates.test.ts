import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { createUpdates, signedBuild } from "./updates";

function setup() {
  const updater = Object.assign(new EventEmitter(), {
    autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(async () => null),
    quitAndInstall: vi.fn(),
  });
  const stop = vi.fn(async () => {});
  const publish = vi.fn();
  const updates = createUpdates(updater, publish, stop);
  return { updates, updater, stop, publish };
}

it("disables dev and unsigned builds", async () => {
  expect(signedBuild(false, process.execPath)).toBe(false);
  expect(signedBuild(true, __filename)).toBe(false);
  const publish = vi.fn();
  const updates = createUpdates(undefined, publish, vi.fn());
  await updates.check();
  await updates.install();
  expect(updates.state()).toEqual({ kind: "disabled" });
  expect(publish).not.toHaveBeenCalled();
});
it("stays idle without a release and skips overlapping checks", async () => {
  const { updates, updater } = setup();
  const checking = updates.check();
  expect(updates.state().kind).toBe("checking");
  await updates.check();
  updater.emit("update-not-available");
  await checking;
  expect(updates.state().kind).toBe("idle");
  expect(updater.checkForUpdates).toHaveBeenCalledOnce();
});
it("reports progress and retries after download and check failures", async () => {
  const { updates, updater, publish } = setup();
  updater.emit("update-available");
  updater.emit("download-progress", { percent: 45.9 });
  expect(publish).toHaveBeenLastCalledWith({ kind: "downloading", percent: 46 });
  await updates.check();
  expect(updater.checkForUpdates).not.toHaveBeenCalled();
  updater.emit("error", new Error("network"));
  expect(updates.state().kind).toBe("error");
  updater.checkForUpdates.mockRejectedValueOnce(new Error("offline"));
  await updates.check();
  expect(updates.state().kind).toBe("error");
  await updates.check();
  expect(updates.state().kind).toBe("idle");
});
it("waits for shutdown once before installing a ready update", async () => {
  const { updates, updater, stop } = setup();
  expect(updater.autoInstallOnAppQuit).toBe(false);
  await updates.install();
  expect(stop).not.toHaveBeenCalled();
  updater.emit("update-downloaded", { version: "2.0.0" });
  expect(updates.state()).toEqual({ kind: "ready", version: "2.0.0" });
  let finish!: () => void;
  stop.mockReturnValue(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  const installing = updates.install();
  await updates.install();
  expect(stop).toHaveBeenCalledOnce();
  expect(updater.quitAndInstall).not.toHaveBeenCalled();
  finish();
  await installing;
  await updates.install();
  expect(updater.quitAndInstall).toHaveBeenCalledOnce();
});
