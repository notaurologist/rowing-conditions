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

const MARK_CLEAR = 18; // px from the arrow's middle line to the mark's center: head, outline and mark

/**
 * How far from the boat the arrow's tail starts and its tip ends, in px along the wind. It comes at
 * the boat from upwind, or leaves it downwind where it would be cut off by the frame or cover the
 * location's mark.
 */
export function boatArrow(boat: Place, toward: number, mark: Place): { tail: number; tip: number } {
  const reach = ARROW_GAP + ARROW_LENGTH;
  const radians = (toward * Math.PI) / 180;
  const wind = { x: Math.sin(radians), y: -Math.cos(radians) };
  const from = inPixels(boat);
  const to = inPixels(mark);
  const off = { x: to.x - from.x, y: to.y - from.y };
  const along = off.x * wind.x + off.y * wind.y; // the mark's place, downwind of the boat
  const beside = off.x * wind.y - off.y * wind.x;
  const upwind = { tail: -reach, tip: -ARROW_GAP };
  const downwind = { tail: ARROW_GAP, tip: reach };
  const fits = ({ tail, tip }: typeof upwind) => {
    const far = Math.abs(tail) > Math.abs(tip) ? tail : tip;
    const x = from.x + wind.x * far;
    const y = from.y + wind.y * far;
    return x > 6 && x < FRAME.width - 6 && y > 6 && y < FRAME.height - 6;
  };
  const clear = ({ tail, tip }: typeof upwind) =>
    Math.hypot(along - Math.max(tail, Math.min(tip, along)), beside) >= MARK_CLEAR;
  if (!fits(upwind)) return downwind;
  return !clear(upwind) && fits(downwind) ? downwind : upwind;
}

type Side = 'above' | 'below' | 'left' | 'right';
export type LabelSide = Side | `${'above' | 'below'}-${'left' | 'right'}`;
const LABEL = { height: 18, perLetter: 7, most: 150 }; // px, as features.css draws it
const CORNER = 8; // px a corner label reaches back over the mark, so the two line up

const RING = 28; // px, the ring around the boat and a little room
const NEAR = 8; // px between the mark and its label, where nothing is in the way

/** The space a label takes on one side of the location's mark, in the pixels of FRAME. */
export function labelBox(view: RiverView, name: string, side: LabelSide) {
  const near = boxAt(view, name, side, NEAR);
  if (!touches(near, firstPlace(view), RING)) return near;
  // Moved out until it clears the ring, less however far out the mark already is.
  const { x, y } = view.location; // from the river's nearest point, where the boat starts
  const [first] = side.split('-');
  const out = first === 'above' ? y : first === 'below' ? -y : first === 'left' ? -x : x;
  const px = view.width / FRAME.width;
  return boxAt(view, name, side, Math.ceil(Math.max(NEAR, RING - Math.max(0, out / px))));
}

function boxAt(view: RiverView, name: string, side: LabelSide, gap: number) {
  const mark = inPixels(placeOf(view, view.location));
  const width = Math.min(LABEL.most, name.length * LABEL.perLetter + 8);
  const [first, second] = side.split('-');
  let x = mark.x - width / 2;
  if (side === 'left') x = mark.x - gap - width;
  if (side === 'right') x = mark.x + gap;
  if (second === 'left') x = mark.x + CORNER - width;
  if (second === 'right') x = mark.x - CORNER;
  let y = mark.y - LABEL.height / 2;
  if (first === 'above') y = mark.y - gap - LABEL.height;
  if (first === 'below') y = mark.y + gap;
  return { x, y, width, height: LABEL.height, gap };
}

const inPixels = ({ left, top }: Place) => ({ x: left * FRAME.width, y: top * FRAME.height });
const firstPlace = (view: RiverView) => inPixels(placeOf(view, pointAlong(view.line, view.start)));

/** Whether a box comes closer than `r` px to a point. */
function touches(box: ReturnType<typeof boxAt>, p: XY, r: number): boolean {
  const dx = p.x - Math.max(box.x, Math.min(box.x + box.width, p.x));
  const dy = p.y - Math.max(box.y, Math.min(box.y + box.height, p.y));
  return Math.hypot(dx, dy) < r;
}

/**
 * The side of the location's mark its label goes on: away from the river, unless the boat's ring or
 * the wind's arrow would cover it there. Worked out for the boat's first place, so the label doesn't
 * jump about while the boat is dragged.
 */
export function labelSide(view: RiverView, name: string, toward: number | null): LabelSide {
  const { x, y } = view.location; // from the river's nearest point
  const upright = y > 0 ? (['above', 'below'] as const) : (['below', 'above'] as const);
  const across = x > 0 ? (['right', 'left'] as const) : (['left', 'right'] as const);
  const sides: LabelSide[] = [
    ...(Math.abs(x) > Math.abs(y) ? [...across, ...upright] : [...upright, ...across]),
    ...across.flatMap((a) => upright.map((u) => `${u}-${a}` as const)),
  ];
  const place = placeOf(view, pointAlong(view.line, view.start));
  const boat = inPixels(place);
  const covered = [{ ...boat, r: RING, cost: 10 }]; // the ring matters more than all of the arrow
  if (toward !== null) {
    const { tail, tip } = boatArrow(place, toward, placeOf(view, view.location));
    const radians = (toward * Math.PI) / 180;
    for (const share of [0, 0.25, 0.5, 0.75, 1]) {
      const d = tail + share * (tip - tail);
      covered.push({
        x: boat.x + Math.sin(radians) * d,
        y: boat.y - Math.cos(radians) * d,
        r: 8,
        cost: 1,
      });
    }
  }
  const cost = (side: LabelSide) => {
    const box = labelBox(view, name, side);
    const cut =
      box.x < 0 ||
      box.y < 0 ||
      box.x + box.width > FRAME.width ||
      box.y + box.height > FRAME.height;
    let total = cut ? 10 : 0;
    for (const c of covered) if (touches(box, c, c.r)) total += c.cost;
    return total;
  };
  return sides.reduce((best, side) => (cost(side) < cost(best) ? side : best));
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
