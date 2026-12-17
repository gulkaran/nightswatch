import { AttentionSnapshotSchema } from "@nightswatch/shared";
import { expect, it, vi } from "vitest";
import { createAttention } from "./attention";

const ramp = { id: "ramp", company: "Ramp", title: "Engineer" };
const notion = { ...ramp, id: "notion", company: "Notion" };

it("seeds silently and only alerts on entry, including re-entry at the same count", () => {
  const badge = vi.fn();
  const notify = vi.fn();
  const attention = createAttention(badge, notify);
  attention.update({ count: 2, ready: [ramp] });
  attention.update({ count: 2, ready: [ramp] });
  expect(notify).not.toHaveBeenCalled();
  attention.update({ count: 2, ready: [ramp, notion] });
  attention.update({ count: 2, ready: [notion] });
  attention.update({ count: 2, ready: [notion, ramp] });
  attention.update({ count: 0, ready: [] });
  attention.update({ count: 0, ready: [] });
  expect(notify.mock.calls).toEqual([[notion], [ramp]]);
  expect(badge.mock.calls).toEqual([["2"], [""]]);
});

it("clears the Dock and seeds the next server silently", () => {
  const badge = vi.fn();
  const notify = vi.fn();
  const attention = createAttention(badge, notify);
  attention.update({ count: 1, ready: [ramp] });
  attention.reset();
  attention.update({ count: 1, ready: [notion] });
  expect(notify).not.toHaveBeenCalled();
  expect(badge.mock.calls).toEqual([["1"], [""], ["1"]]);
});

it("rejects malformed IPC snapshots", () => {
  for (const snapshot of [
    { count: -1, ready: [] },
    { count: 0.5, ready: [] },
    { count: 1, ready: [{ ...ramp, id: "" }] },
  ]) {
    expect(AttentionSnapshotSchema.safeParse(snapshot).success).toBe(false);
  }
});
