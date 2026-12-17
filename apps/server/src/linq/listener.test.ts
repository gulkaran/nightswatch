import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { runListener } from "./listener.js";

const spawn = vi.hoisted(() => vi.fn<() => ReturnType<typeof child>>());
vi.mock("node:child_process", () => ({ spawn }));

function child() {
  return Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn() });
}

it("runs only the saved credential, backs off after crashes and stops the current CLI", async () => {
  vi.useFakeTimers();
  const first = child();
  const second = child();
  spawn.mockReturnValueOnce(first).mockReturnValueOnce(second);
  const health = vi.fn();
  const stop = runListener("mock-token", vi.fn(), health);
  try {
    expect(spawn).toHaveBeenCalledWith(
      "linq",
      ["webhooks", "listen", "--events", "message.received", "--json"],
      expect.objectContaining({
        env: expect.objectContaining({
          LINQ_TOKEN: "mock-token",
          HOME: expect.not.stringMatching(/^$/),
        }),
      }),
    );
    first.emit("close", 1);
    expect(health).toHaveBeenCalledWith(false);
    await vi.advanceTimersByTimeAsync(999);
    expect(spawn).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(spawn).toHaveBeenCalledTimes(2);
    second.stdout.write("Listening for events...\n");
    expect(health).toHaveBeenLastCalledWith(true);
  } finally {
    const done = stop();
    second.emit("close", 0);
    await done;
    vi.useRealTimers();
  }
  expect(second.kill).toHaveBeenCalledWith("SIGTERM");
  expect(spawn).toHaveBeenCalledTimes(2);
});
