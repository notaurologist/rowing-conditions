import { describe, expect, it } from 'vitest';
import { createPendingWrites } from './pendingWrites.ts';

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const never = new Promise<void>(() => {});

describe('createPendingWrites (#166)', () => {
  it('settles at once when nothing is pending', async () => {
    await expect(createPendingWrites({ graceMs: 60_000 }).settle()).resolves.toBeUndefined();
  });

  it('waits for a write that finishes within the grace period', async () => {
    const writes = createPendingWrites({ graceMs: 60_000 });
    let done = false;
    writes.track(
      delay(10).then(() => {
        done = true;
      }),
    );
    await writes.settle();
    expect(done).toBe(true);
  });

  it('stops waiting for a write when the grace period ends', async () => {
    const writes = createPendingWrites({ graceMs: 10 });
    writes.track(never);
    await expect(writes.settle()).resolves.toBeUndefined();
  });

  it('waits for a write that starts while it is settling', async () => {
    const writes = createPendingWrites({ graceMs: 60_000 });
    let warned = false;
    writes.track(
      delay(5).then(() => {
        writes.track(
          delay(5).then(() => {
            warned = true;
          }),
        );
      }),
    );
    await writes.settle();
    expect(warned).toBe(true);
  });
});
