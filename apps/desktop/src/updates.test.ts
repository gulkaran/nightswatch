import { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { createGithubUpdates, createUpdates, githubUpdate, updateMode } from "./updates";

vi.mock("node:child_process", () => ({
  spawnSync: (_command: string, args: string[]) => ({
    status: 0,
    stderr: Buffer.from(
      args.at(-1) === "signed-app"
        ? "Authority=Developer ID Application: Nightswatch"
        : "Signature=adhoc",
    ),
  }),
}));

it.runIf(process.platform === "darwin")(
  "uses automatic updates only for Developer ID builds",
  () => {
    expect(updateMode(true, "signed-app")).toBe("signed");
    expect(updateMode(true, "adhoc-app")).toBe("github");
  },
);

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

it("disables dev builds and checks GitHub on unsigned Macs", async () => {
  expect(updateMode(false, process.execPath)).toBe("disabled");
  expect(updateMode(true, __filename)).toBe(process.platform === "darwin" ? "github" : "disabled");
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

const releases = "https://github.com/gulkaran/nightswatch/releases";
const dmg = `${releases}/download/v1.10.0/Nightswatch-1.10.0-arm64.dmg`;
const release = {
  tag_name: "v1.10.0",
  assets: [{ browser_download_url: `${dmg}.blockmap` }, { browser_download_url: dmg }],
};

it("compares stable release tags by semantic version", () => {
  expect(githubUpdate(release, "1.9.9")).toEqual({ version: "1.10.0", url: dmg });
  for (const tag_name of ["v1.9.9", "v1.9.8", "v2.0.0-beta.1", "latest"]) {
    expect(githubUpdate({ tag_name }, "1.9.9")).toBeUndefined();
  }
});

it.each([
  dmg.replace("https:", "http:"),
  dmg.replace("github.com", "github.com.evil.test"),
  dmg.replace("gulkaran", "other"),
  dmg.replace("Nightswatch", "../Nightswatch"),
  "file:///app.dmg",
  `${dmg}.zip`,
])("falls back to the release page for %s", (url) => {
  expect(
    githubUpdate(
      { ...release, html_url: "file:///bad", assets: [{ browser_download_url: url }] },
      "1.0.0",
    )?.url,
  ).toBe(`${releases}/tag/v1.10.0`);
});

it("opens only a checked release and refreshes it on subsequent checks", async () => {
  const open = vi.fn();
  const publish = vi.fn();
  const updates = createGithubUpdates("1.9.9", publish, open);
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json(release))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({ tag_name: "v2.0.0" }));
  try {
    await updates.install();
    expect(open).not.toHaveBeenCalled();
    await Promise.all([updates.check(), updates.check()]);
    expect(request).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledWith({ kind: "available", version: "1.10.0" });
    await updates.check();
    await updates.install();
    expect(open).toHaveBeenCalledWith(dmg);
    await updates.check();
    await updates.install();
    expect(open).toHaveBeenLastCalledWith(`${releases}/tag/v2.0.0`);
  } finally {
    request.mockRestore();
  }
});
