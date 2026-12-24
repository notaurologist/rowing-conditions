import { bearing, lengthOf, pointAlong, wrapDegrees, type XY } from './plane.ts';

// How the wind meets a boat on a river. Context only: it never changes whether an hour is within
// limits. It is one forecast wind over open ground, so it knows nothing of banks, trees or current.

export type RowingDirection = 'upriver' | 'downriver';

export type WindOnBoat = 'headwind' | 'crossHeadwind' | 'crosswind' | 'crossTailwind' | 'tailwind';

/** The angle between the bow and where the wind comes from, 0 (dead ahead) to 180 (dead astern). */
export function windAngle(bow: number, windFrom: number): number {
  const off = wrapDegrees(windFrom - bow);
  return off > 180 ? 360 - off : off;
}

/** Each kind of wind reaches up to and including its last angle (#186). */
export function windOnBoat(bow: number, windFrom: number): WindOnBoat {
  const angle = windAngle(bow, windFrom);
  if (angle <= 30) return 'headwind';
  if (angle <= 60) return 'crossHeadwind';
  if (angle <= 120) return 'crosswind';
  if (angle <= 150) return 'crossTailwind';
  return 'tailwind';
}

// The river's direction is taken over this stretch each side of the boat, so a small wiggle in the
// mapped line doesn't turn it. A boat is up to 18 m long.
const STRETCH_M = 50;

/** Where the bow points, `along` meters down a line that runs downstream. */
export function boatHeading(line: readonly XY[], along: number, rowing: RowingDirection): number {
  const at = Math.max(0, Math.min(lengthOf(line), along));
  const downstream =
    bearing(pointAlong(line, at - STRETCH_M), pointAlong(line, at + STRETCH_M)) ??
    bearing(pointAlong(line, 0), pointAlong(line, Number.POSITIVE_INFINITY)) ??
    0;
  return wrapDegrees(rowing === 'downriver' ? downstream : downstream + 180);
}
