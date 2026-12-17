import type { AttentionSnapshot } from "@nightswatch/shared";

export function createAttention(
  badge: (label: string) => void,
  notify: (application: AttentionSnapshot["ready"][number]) => void,
) {
  let count = 0;
  let previous: Set<string> | undefined;

  return {
    update(snapshot: AttentionSnapshot) {
      if (count !== snapshot.count) {
        count = snapshot.count;
        badge(count > 0 ? String(count) : "");
      }
      const ready = new Set<string>();
      for (const application of snapshot.ready) {
        if (previous && !previous.has(application.id) && !ready.has(application.id))
          notify(application);
        ready.add(application.id);
      }
      previous = ready;
    },
    reset() {
      if (count) badge("");
      count = 0;
      previous = undefined;
    },
  };
}
