import { expect, it, vi } from "vitest";
import { openTestDatabase } from "../db/test-db.js";
import { spawnCliExecutor } from "../providers/index.js";
import { upsertStageModelRoute } from "../settings/index.js";
import { answer } from "./service.js";

vi.mock("../providers/runner.js", async (original) => ({
  ...(await original<typeof import("../providers/runner.js")>()),
  spawnCliExecutor: vi.fn(),
}));

it("keeps agy output format and sandbox arguments intact for Raven", async () => {
  const handle = openTestDatabase();
  try {
    upsertStageModelRoute(handle.db, "assistant", {
      provider: "agy",
      model: "test-model",
      thinkingLevel: "low",
    });
    const run = vi.mocked(spawnCliExecutor);
    run.mockResolvedValueOnce({
      exitCode: 0,
      timedOut: false,
      durationMs: 1,
      stderr: "",
      stdout: JSON.stringify({
        event: "result",
        result: { response: JSON.stringify({ tool: "reply", text: "Hello" }) },
      }),
    });
    await answer(handle.db, { channel: "linq", chatId: "private" });
    const args = run.mock.calls[0]?.[0].args ?? [];
    expect(args).toContain("--sandbox");
    expect(args[args.indexOf("--output-format") + 1]).toBe("stream-json");
  } finally {
    handle.close();
  }
});
