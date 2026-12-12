/**
 * One tab's work, one task at a time, so a read never races a fill or another read. A read asked
 * for while another is still waiting to start shares that one: the page is read once, after
 * whatever runs now. A read asked for while one runs waits for a fresh read, since the page may
 * have changed after the running read looked.
 */
export interface TabQueue {
  run<T>(task: () => Promise<T>): Promise<T>;
  read<T>(task: () => Promise<T>): Promise<T>;
}

export function createTabQueue(): TabQueue {
  let tail: Promise<unknown> = Promise.resolve();
  let waitingRead: Promise<unknown> | null = null;

  const run = <T>(task: () => Promise<T>): Promise<T> => {
    const next = tail.then(task, task);
    tail = next.catch(() => {});
    return next;
  };

  return {
    run,
    read<T>(task: () => Promise<T>): Promise<T> {
      if (waitingRead) {
        return waitingRead as Promise<T>;
      }
      const queued = run(() => {
        waitingRead = null;
        return task();
      });
      waitingRead = queued;
      return queued;
    },
  };
}
