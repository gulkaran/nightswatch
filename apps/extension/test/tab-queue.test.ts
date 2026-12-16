import { describe, expect, it } from "vitest";
import { createTabQueue } from "../src/lib/tab-queue.js";

function deferred() {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe("createTabQueue", () => {
  it("runs a tab's tasks one at a time, in the order they were asked for", async () => {
    const queue = createTabQueue();
    const log: string[] = [];
    const gate = deferred();

    const fill = queue.run(async () => {
      log.push("fill starts");
      await gate.promise;
      log.push("fill ends");
    });
    const attach = queue.run(async () => {
      log.push("attach");
    });
    await Promise.resolve();
    gate.resolve();
    await Promise.all([fill, attach]);

    expect(log).toEqual(["fill starts", "fill ends", "attach"]);
  });

  it("reads the page once after a fill for every read asked for meanwhile", async () => {
    const queue = createTabQueue();
    const gate = deferred();
    let reads = 0;
    let filled = false;

    const fill = queue.run(async () => {
      await gate.promise;
      filled = true;
    });
    const read = async () => {
      reads += 1;
      return filled;
    };
    const asked = [queue.read(read), queue.read(read), queue.read(read)];
    gate.resolve();
    await fill;

    expect(await Promise.all(asked)).toEqual([true, true, true]);
    expect(reads).toBe(1);
  });

  it("reads again when asked while a read is already looking at the page", async () => {
    const queue = createTabQueue();
    const started = deferred();
    const gate = deferred();
    let reads = 0;

    const first = queue.read(async () => {
      reads += 1;
      started.resolve();
      await gate.promise;
      return reads;
    });
    await started.promise;
    const second = queue.read(async () => {
      reads += 1;
      return reads;
    });
    gate.resolve();

    expect(await first).toBe(1);
    expect(await second).toBe(2);
  });

  it("keeps going after a task fails", async () => {
    const queue = createTabQueue();

    await expect(
      queue.run(async () => {
        throw new Error("The frame went away");
      }),
    ).rejects.toThrow("The frame went away");
    await expect(queue.run(async () => "next")).resolves.toBe("next");
  });
});
