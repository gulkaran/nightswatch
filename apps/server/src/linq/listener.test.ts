import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { expect, it, vi } from "vitest";
import { runListener } from "./listener.js";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));

it("runs only the saved credential, backs off after crashes and stops the current CLI", async () => {
  vi.useFakeTimers();
  const child = () =>
    Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill: vi.fn() });
  const first = child();
  const second = child();
  const start = vi.mocked(spawn);
  start
    .mockReturnValueOnce(first as unknown as ReturnType<typeof spawn>)
    .mockReturnValueOnce(second as unknown as ReturnType<typeof spawn>);
  const health = vi.fn();
  const stop = runListener("mock-token", vi.fn(), health);
  try {
    expect(start).toHaveBeenCalledWith(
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
    expect(start).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(start).toHaveBeenCalledTimes(2);
    second.stdout.write("Listening for events...\n");
    expect(health).toHaveBeenLastCalledWith(true);
  } finally {
    const done = stop();
    second.emit("close", 0);
    await done;
    vi.useRealTimers();
  }
  expect(second.kill).toHaveBeenCalledWith("SIGTERM");
  expect(start).toHaveBeenCalledTimes(2);
});
