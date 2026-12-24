import {
  type DisplaySystem,
  isInside,
  lengthOf,
  nearestAlong,
  pointAlong,
  type RiverView,
  type RowingDirection,
  type WindOnBoat,
  windOnBoat,
  type XY,
} from '@rowing/core';
import { compassWord } from '../../lib/format.ts';
import type { WindWords } from './meteogramModel.ts';

// The river map's words and places. Places on the frame are shares of its width and height, so the
// map can be any size. The arrows and the boat keep their size, set for a phone's frame.

/** The frame on a phone 375 px wide: what a pixel of an arrow or the boat is a share of. */
export const FRAME = { width: 375, height: 244 };

const WIND_WORDS: Record<WindOnBoat, string> = {
  headwind: 'Headwind',
  crossHeadwind: 'Cross-headwind',
  crosswind: 'Crosswind',
  crossTailwind: 'Cross-tailwind',
  tailwind: 'Tailwind',
};

/** How the hour's wind meets a boat with this bow, for the heading. */
export function windHere(wind: WindWords, bow: number): string {
  if (wind.toward !== null) return `${WIND_WORDS[windOnBoat(bow, wind.toward + 180)]} here`;
  if (wind.text === 'calm') return 'Calm';
  return wind.text === 'no forecast' ? 'Wind unknown' : 'Wind direction unknown';
}

export interface Place {
  left: number; // shares of the frame, 0 to 1 inside it
  top: number;
}

export const placeOf = (view: RiverView, p: XY): Place => ({
  left: 0.5 + p.x / view.width,
  top: 0.5 - p.y / view.height,
});

export const pointAt = (view: RiverView, { left, top }: Place): XY => ({
  x: (left - 0.5) * view.width,
  y: (0.5 - top) * view.height,
});

const percent = (share: number) => `${(share * 100).toFixed(2)}%`;
export const at = ({ left, top }: Place) => ({ left: percent(left), top: percent(top) });

/** The water as one SVG path, in the pixels of FRAME. */
export function waterPath(view: RiverView): string {
  const ring = (points: readonly XY[]) =>
    `M${points
      .map((p) => {
        const { left, top } = placeOf(view, p);
        return `${(left * FRAME.width).toFixed(1)} ${(top * FRAME.height).toFixed(1)}`;
      })
      .join('L')}Z`;
  return view.water.map((polygon) => polygon.map(ring).join('')).join('');
}

const COLUMNS = 6;
const ROWS = 4;
const ARROW = 18; // px kept clear around a small arrow
const SPREAD = [-1, -0.5, 0, 0.5, 1];

/**
 * Places for small wind arrows: a grid over land and water alike, since one forecast covers both.
 * One that would cross a bank, or sit on the location, is left out.
 */
export function arrowPlaces(view: RiverView): Place[] {
  const px = view.width / FRAME.width;
  const cells = Array.from({ length: COLUMNS * ROWS }, (_, i) => ({
    left: ((i % COLUMNS) + 0.5) / COLUMNS,
    top: (Math.floor(i / COLUMNS) + 0.5) / ROWS,
  }));
  return cells.filter((cell) => {
    const p = pointAt(view, cell);
    const corners = SPREAD.flatMap((x) =>
      SPREAD.map((y) => ({ x: p.x + x * ARROW * px, y: p.y + y * ARROW * px })),
    );
    const wet = corners.filter((c) => view.water.some((rings) => isInside(c, rings))).length;
    const whole = wet === 0 || wet === corners.length;
    return whole && Math.hypot(p.x - view.location.x, p.y - view.location.y) > 2 * ARROW * px;
  });
}

const ARROW_GAP = 34; // px from the boat to the wind's arrow, clear of its hull and wake
const ARROW_LENGTH = 36;

/**
 * How far from the boat the arrow's tail starts and its tip ends, in px along the wind. It comes at
 * the boat from upwind, or leaves it downwind where it would be cut off by the frame.
 */
export function boatArrow(boat: Place, toward: number): { tail: number; tip: number } {
  const reach = ARROW_GAP + ARROW_LENGTH;
  const radians = (toward * Math.PI) / 180;
  const x = boat.left * FRAME.width - Math.sin(radians) * reach;
  const y = boat.top * FRAME.height + Math.cos(radians) * reach;
  const fits = x > 6 && x < FRAME.width - 6 && y > 6 && y < FRAME.height - 6;
  return fits ? { tail: -reach, tip: -ARROW_GAP } : { tail: ARROW_GAP, tip: reach };
}

type Side = 'above' | 'below' | 'left' | 'right';
const LABEL = { height: 18, perLetter: 7, most: 150 }; // px, as features.css draws it

const RING = 28; // px, the ring around the boat and a little room

/** How far the location's label is from its mark: clear of the boat's ring at its first place. */
export function labelGap(view: RiverView): number {
  const away = Math.hypot(view.location.x, view.location.y) / (view.width / FRAME.width);
  return Math.round(Math.max(8, RING - away));
}

/**
 * The side of the location's mark its label goes on: away from the river, unless the boat or the
 * wind's arrow would cover it there. Worked out for the boat's first place, so the label doesn't
 * jump about while the boat is dragged.
 */
export function labelSide(view: RiverView, name: string, toward: number | null): Side {
  const { x, y } = view.location; // from the river's nearest point
  const upright: Side[] = y > 0 ? ['above', 'below'] : ['below', 'above'];
  const across: Side[] = x > 0 ? ['right', 'left'] : ['left', 'right'];
  const sides = Math.abs(x) > Math.abs(y) ? [...across, ...upright] : [...upright, ...across];
  const boat = placeOf(view, pointAlong(view.line, view.start));
  const covered = [{ x: boat.left * FRAME.width, y: boat.top * FRAME.height, r: 14 }];
  if (toward !== null) {
    const { tail, tip } = boatArrow(boat, toward);
    const radians = (toward * Math.PI) / 180;
    for (const share of [0, 0.25, 0.5, 0.75, 1]) {
      const d = tail + share * (tip - tail);
      covered.push({
        x: boat.left * FRAME.width + Math.sin(radians) * d,
        y: boat.top * FRAME.height - Math.cos(radians) * d,
        r: 8,
      });
    }
  }
  const mark = placeOf(view, view.location);
  const gap = labelGap(view);
  const width = Math.min(LABEL.most, name.length * LABEL.perLetter + 8);
  const hits = (side: Side) => {
    const off = { above: [0, -1], below: [0, 1], left: [-1, 0], right: [1, 0] }[side];
    const cx = mark.left * FRAME.width + (off[0] ?? 0) * (gap + width / 2);
    const cy = mark.top * FRAME.height + (off[1] ?? 0) * (gap + LABEL.height / 2);
    return covered.filter(
      (c) => Math.abs(c.x - cx) < width / 2 + c.r && Math.abs(c.y - cy) < LABEL.height / 2 + c.r,
    ).length;
  };
  // The least covered: with the boat right on the location, every side is a little.
  return sides.reduce((best, side) => (hits(side) < hits(best) ? side : best));
}

/** What the button says: along a river, or by compass on a lake, where nobody rows "upriver". */
export const rowingWords = (kind: 'river' | 'lake', rowing: RowingDirection, bow: number) =>
  kind === 'river' ? `Rowing ${rowing}` : `Rowing ${compassWord(bow)}`;

const KM = 1000;
const MILE = 1609.344;

/** Where the boat is, for a screen reader: "0.4 miles upriver of Boathouse". */
export function boatPlace(
  view: RiverView,
  along: number,
  kind: 'river' | 'lake',
  name: string,
  units: DisplaySystem,
): string {
  const off = along - view.start;
  const amount = (Math.abs(off) / (units === 'us' ? MILE : KM)).toFixed(1);
  if (amount === '0.0') return `Beside ${name}`;
  const distance = `${amount} ${units === 'us' ? (amount === '1.0' ? 'mile' : 'miles') : 'km'}`;
  const from = pointAlong(view.line, view.start);
  const to = pointAlong(view.line, along);
  const bearing = (Math.atan2(to.x - from.x, to.y - from.y) * 180) / Math.PI;
  const way = kind === 'river' ? (off < 0 ? 'upriver' : 'downriver') : compassWord(bearing);
  return `${distance} ${way} of ${name}`;
}

/** Whether the map's right (or its top) is downriver, so arrow keys move the boat as they point. */
export function keysRunDownriver(view: RiverView): boolean {
  const a = pointAlong(view.line, 0);
  const b = pointAlong(view.line, lengthOf(view.line));
  return Math.abs(b.x - a.x) >= Math.abs(b.y - a.y) ? b.x >= a.x : b.y >= a.y;
}

const DRAG_REACH = 0.2; // of the frame's width, along the river, for each movement

/** Where a drag takes the boat: along the river from where it is, never across to another bend. */
export function dragged(view: RiverView, along: number, to: XY): number {
  const reach = view.width * DRAG_REACH;
  return nearestAlong(view.line, to, { from: along - reach, to: along + reach }).along;
}

const TAP_REACH = 24; // px

/** Where a tap puts the boat: the nearest place on the river, or null when it isn't near it. */
export function tapped(view: RiverView, widthM: number, to: XY): number | null {
  const near = nearestAlong(view.line, to);
  const reach = widthM / 2 + (TAP_REACH * view.width) / FRAME.width;
  return near.distance <= reach ? near.along : null;
}
