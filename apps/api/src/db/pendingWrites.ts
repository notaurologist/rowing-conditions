// How long a response waits for database writes once it's otherwise ready. A database that's awake
// answers in milliseconds, so this only runs out when it's slow.
export const WRITE_GRACE_MS = 500;

export interface PendingWrites {
  // Follows a write that has started. The write must never reject.
  track(write: Promise<void>): void;
  // Resolves when every write has ended, or after graceMs. The app calls it before each response,
  // because a Vercel function may be paused as soon as it has responded, and a write still pending
  // then may never reach the database (#166).
  settle(): Promise<void>;
}

export function createPendingWrites({ graceMs = WRITE_GRACE_MS } = {}): PendingWrites {
  const pending = new Set<Promise<void>>();

  // Loops, because a write that fails can record a warning, which is another write.
  const drain = async () => {
    while (pending.size > 0) await Promise.all(pending);
  };

  return {
    track(write) {
      pending.add(write);
      void write.finally(() => pending.delete(write));
    },
    async settle() {
      if (pending.size === 0) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const grace = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, graceMs);
      });
      await Promise.race([drain(), grace]);
      clearTimeout(timer);
    },
  };
}
