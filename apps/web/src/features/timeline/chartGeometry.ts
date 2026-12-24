import type { MeteogramLimit } from './meteogramModel.ts';

// Shapes and label places worked out from a row's values, with no drawing. Positions along the
// time axis are in hours, as in meteogramModel; an hour's value sits at its middle.

export interface PlotPoint {
  at: number;
  value: number;
}

type Comparison = MeteogramLimit['comparison'];

const isPast = (value: number, limit: number, comparison: Comparison) =>
  comparison === 'max' ? value > limit : value < limit;

/**
 * The stretches of a line that are past a limit, each starting and ending where the line crosses
 * it (or where the values start or stop). `values` has one entry per hour; null is a gap.
 */
export function pastLimit(
  values: readonly (number | null)[],
  limit: number,
  comparison: Comparison,
): PlotPoint[][] {
  const runs: PlotPoint[][] = [];
  let run: PlotPoint[] | null = null;
  let previous: PlotPoint | null = null;
  values.forEach((value, i) => {
    if (value === null) {
      run = null;
      previous = null;
      return;
    }
    const point = { at: i + 0.5, value };
    const past = isPast(value, limit, comparison);
    if (previous && past !== (run !== null)) {
      const share = (limit - previous.value) / (value - previous.value);
      const crossing = { at: previous.at + share * (point.at - previous.at), value: limit };
      if (past) {
        run = [crossing];
        runs.push(run);
      } else {
        run?.push(crossing);
        run = null;
      }
    } else if (past && !run) {
      run = [];
      runs.push(run);
    }
    if (past) run?.push(point);
    previous = point;
  });
  // An hour on its own covers its whole hour, or it would have no width to see.
  const alone = isolatedHours(values).filter(([p]) => p && isPast(p.value, limit, comparison));
  return [...runs.filter((r) => r.length > 1), ...alone];
}

/** Values with a gap on both sides. Drawn as wide as their hour, since a point has no length. */
export function isolatedHours(values: readonly (number | null)[]): PlotPoint[][] {
  return values.flatMap((value, i) =>
    value !== null && (values[i - 1] ?? null) === null && (values[i + 1] ?? null) === null
      ? [
          [
            { at: i, value },
            { at: i + 1, value },
          ],
        ]
      : [],
  );
}

/** The stretches with no value that are at least `hours` long, to be labeled in words. */
export function longGaps(
  values: readonly (number | null)[],
  hours: number,
): { from: number; to: number }[] {
  const gaps: { from: number; to: number }[] = [];
  let from = 0;
  for (let i = 0; i <= values.length; i++) {
    if (i < values.length && (values[i] ?? null) === null) continue;
    if (i - from >= hours) gaps.push({ from, to: i });
    from = i + 1;
  }
  return gaps;
}

/** pastLimit for bars, which fill their whole hour. */
export function barsPastLimit(
  values: readonly (number | null)[],
  limit: number,
  comparison: Comparison,
): PlotPoint[][] {
  return values.flatMap((value, i) =>
    value !== null && isPast(value, limit, comparison)
      ? [
          [
            { at: i, value },
            { at: i + 1, value },
          ],
        ]
      : [],
  );
}

// Limit labels. Each sits just above or below its line, at the end or partway along, wherever it
// covers the least: a data line, another limit's line or label, a scale number, or hatching.
// Worked out for the narrowest plot (a 375 px phone). A wider plot gives a label a smaller share
// of the width, so a place that is clear on a phone stays clear.
export const NARROWEST_PLOT = 343;
export const LIMIT_LABEL_HEIGHT = 17;
export const LIMIT_LABEL_GAP = 3; // between a label and its line
export const SCALE_LABEL_HEIGHT = 14;
const CHAR_WIDTH = 6.8; // --text-label, semibold, with room for its outline
export const LABEL_INSET = 28; // left labels start after the scale's marks

export interface LimitPlace {
  align: 'left' | 'center' | 'right';
  at: number; // share of the plot's width: the label's left edge, center or right edge
  side: 'above' | 'below';
}

export interface LimitPlacementInput {
  limits: readonly Pick<MeteogramLimit, 'value' | 'label' | 'comparison' | 'metric'>[];
  series: readonly { metric: string; values: readonly (number | null)[] }[];
  heightPx: number;
  y: (value: number) => number; // px from the plot's top
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const PLACES: readonly LimitPlace[] = (
  [
    ['right', 1],
    ['left', 0],
    ['center', 0.8],
    ['center', 0.7],
    ['center', 0.6],
    ['center', 0.5],
    ['center', 0.4],
    ['center', 0.3],
  ] as const
).flatMap(([align, at]) => [
  { align, at, side: 'above' as const },
  { align, at, side: 'below' as const },
]);

function labelBox(place: LimitPlace, label: string, lineY: number): Box {
  const width = label.length * CHAR_WIDTH;
  const left =
    place.align === 'left'
      ? LABEL_INSET
      : place.align === 'right'
        ? NARROWEST_PLOT - width
        : place.at * NARROWEST_PLOT - width / 2;
  const top =
    place.side === 'above' ? lineY - LIMIT_LABEL_GAP - LIMIT_LABEL_HEIGHT : lineY + LIMIT_LABEL_GAP;
  return { left, right: left + width, top, bottom: top + LIMIT_LABEL_HEIGHT };
}

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

export function placeLimitLabels({
  limits,
  series,
  heightPx,
  y,
}: LimitPlacementInput): LimitPlace[] {
  const lines = limits.map((l) => y(l.value));
  const placed: Box[] = [];
  const scale: Box[] = [
    { left: 0, right: 70, top: 0, bottom: SCALE_LABEL_HEIGHT },
    { left: 0, right: 70, top: heightPx - SCALE_LABEL_HEIGHT, bottom: heightPx },
  ];
  return limits.map((limit, index) => {
    const line = lines[index] ?? 0;
    const cost = (place: LimitPlace) => {
      const box = labelBox(place, limit.label, line);
      let total = 0;
      if (box.top < 0 || box.bottom > heightPx) total += 200;
      total += 100 * placed.filter((p) => overlaps(box, p)).length;
      total += 10 * scale.filter((p) => overlaps(box, p)).length;
      total += 60 * lines.filter((l, i) => i !== index && l > box.top && l < box.bottom).length;
      for (const { metric, values } of series) {
        const x = (i: number) => ((i + 0.5) / values.length) * NARROWEST_PLOT;
        const own = metric === limit.metric;
        values.forEach((value, i) => {
          if (value === null || x(i) < box.left - 4 || x(i) > box.right + 4) return;
          const at = y(value);
          if (at > box.top - 2 && at < box.bottom + 2) total += 4;
          const over = own && isPast(value, limit.value, limit.comparison);
          if (over && (place.side === 'above') === (limit.comparison === 'max')) total += 1;
        });
      }
      return total;
    };
    // The first of the cheapest, so labels keep to the right end when nothing is in the way.
    const best = PLACES.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    placed.push(labelBox(best, limit.label, line));
    return best;
  });
}

/** Whether the scale's top or bottom number is clear of every limit's line and label. */
export function scaleClear(
  end: 'top' | 'bottom',
  { limits, heightPx, y }: LimitPlacementInput,
  places: readonly LimitPlace[],
): boolean {
  const box: Box = {
    left: 0,
    right: 70,
    top: end === 'top' ? 0 : heightPx - SCALE_LABEL_HEIGHT,
    bottom: end === 'top' ? SCALE_LABEL_HEIGHT : heightPx,
  };
  return limits.every((limit, i) => {
    const line = y(limit.value);
    const place = places[i];
    if (line > box.top - 2 && line < box.bottom + 2) return false;
    return !place || !overlaps(box, labelBox(place, limit.label, line));
  });
}

export const WIDE_PLOT = 668; // the narrowest plot in the wide layout (features.css, 700px)

/**
 * Whether the selected hour's chip covers the day label starting at `day` (a share of the width),
 * in a plot this wide. The chip slides along its own width, so it stays inside at both ends.
 */
export function chipCovers(
  chip: { text: string; at: number },
  day: number,
  plotWidth: number,
): boolean {
  const width = chip.text.length * 7.5 + 12;
  const left = chip.at * (plotWidth - width);
  const dayLeft = day * plotWidth;
  return left < dayLeft + 48 && dayLeft < left + width + 4;
}
