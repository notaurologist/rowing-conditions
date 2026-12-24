import { type PointerEvent, useRef } from 'react';

// Choosing an hour by tapping or dragging, on the day bars and on the chart. Scrolling the page
// with a finger on them must not change the hour, so nothing happens on touch down: a tap counts
// when the finger lifts, and a drag once it has moved sideways.

const DRAG_AFTER = 8; // px

export type Gesture = { x: number; y: number; state: 'waiting' | 'dragging' | 'ignored' };

/** What a press has become after moving to (x, y): still waiting, a drag, or not ours. */
export function nextGesture(gesture: Gesture, x: number, y: number): Gesture['state'] {
  if (gesture.state !== 'waiting') return gesture.state;
  const across = Math.abs(x - gesture.x);
  const down = Math.abs(y - gesture.y);
  if (Math.max(across, down) <= DRAG_AFTER) return 'waiting';
  return across > down ? 'dragging' : 'ignored';
}

/** The place along an element, 0 to 1. */
export const shareAlong = (x: number, box: { left: number; width: number }) =>
  Math.max(0, Math.min(1, (x - box.left) / box.width));

/**
 * Handlers for an element whose width is a stretch of time. `pick` gets the place along it.
 * The element needs `touch-action: pan-y`, so the browser keeps vertical scrolling.
 */
export function useHourGesture<T extends HTMLElement>(pick: (share: number) => void) {
  const gesture = useRef<Gesture | null>(null);
  const pickAt = (e: PointerEvent<T>) =>
    pick(shareAlong(e.clientX, e.currentTarget.getBoundingClientRect()));
  return {
    onPointerDown: (e: PointerEvent<T>) => {
      if (!e.isPrimary || e.button !== 0) return;
      gesture.current = { x: e.clientX, y: e.clientY, state: 'waiting' };
      // Keeps the drag when the pointer leaves the element. It doesn't stop the browser scrolling.
      e.currentTarget.setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: PointerEvent<T>) => {
      const g = gesture.current;
      if (!g) return;
      g.state = nextGesture(g, e.clientX, e.clientY);
      if (g.state === 'dragging') pickAt(e);
    },
    onPointerUp: (e: PointerEvent<T>) => {
      if (gesture.current?.state === 'waiting') pickAt(e);
      gesture.current = null;
    },
    // The browser took over, to scroll.
    onPointerCancel: () => {
      gesture.current = null;
    },
  };
}
