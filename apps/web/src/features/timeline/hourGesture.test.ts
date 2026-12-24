import { describe, expect, it } from 'vitest';
import { type Gesture, nextGesture, shareAlong } from './hourGesture.ts';

const pressed: Gesture = { x: 100, y: 100, state: 'waiting' };

describe('nextGesture', () => {
  it('waits while the finger has barely moved, so a tap is still a tap', () => {
    expect(nextGesture(pressed, 106, 95)).toBe('waiting');
  });

  it('becomes a drag when it moves sideways', () => {
    expect(nextGesture(pressed, 112, 105)).toBe('dragging');
    expect(nextGesture(pressed, 85, 100)).toBe('dragging');
  });

  it('ignores a scroll, even if it later drifts sideways', () => {
    expect(nextGesture(pressed, 103, 120)).toBe('ignored');
    expect(nextGesture({ ...pressed, state: 'ignored' }, 200, 120)).toBe('ignored');
  });

  it('stays a drag when the finger drifts up or down', () => {
    expect(nextGesture({ ...pressed, state: 'dragging' }, 112, 300)).toBe('dragging');
  });
});

it('keeps a place along an element between its ends', () => {
  const box = { left: 16, width: 200 };
  expect([116, 0, 500].map((x) => shareAlong(x, box))).toEqual([0.5, 0, 1]);
});
