import { scaleLinear } from '@visx/scale';
import { Area, LinePath } from '@visx/shape';
import { Fragment, useId } from 'react';
import {
  barsPastLimit,
  chipCovers,
  isolatedHours,
  LABEL_INSET,
  type LimitPlace,
  longGaps,
  NARROWEST_PLOT,
  type PlotPoint,
  pastLimit,
  placeLimitLabels,
  scaleClear,
  WIDE_PLOT,
} from './chartGeometry.ts';
import { useHourGesture } from './hourGesture.ts';
import {
  type MeteogramModel,
  type MeteogramPoint,
  type MeteogramRow,
  type MeteogramSeries,
  type Readout,
  readoutText,
} from './meteogramModel.ts';

// Draws the meteogram from its model. Each reading is a band of its own color, with its name and
// its value for the selected hour above the plot. The rows share the time axis; percentages place
// everything horizontally, so the chart fits any width without measuring.

const PLOT_HEIGHT: Record<Exclude<MeteogramRow['kind'], 'message'>, number> = {
  line: 80,
  band: 120,
  bars: 40,
};
const FLOW_HEIGHT = 160;
const GAP_LABEL_HOURS = 9; // "no value" fits in this many hours on a phone

const pct = (n: number, total: number) => `${(n / total) * 100}%`;

function plotHeight(row: MeteogramRow) {
  if (row.kind === 'message') return 0;
  return row.id === 'flow' ? FLOW_HEIGHT : PLOT_HEIGHT[row.kind];
}

// A measurement far off the forecast's scale sits just inside the plot's top or bottom edge.
function observedTop(row: MeteogramRow, y: (v: number) => number) {
  if (row.observed?.offScale === 'above') return 4;
  if (row.observed?.offScale === 'below') return 96;
  return row.observed ? y(row.observed.value) : 0;
}

/** The scale's marks at round values, like the ones on a staff gauge; every other one is long. */
function ScaleMarks({ ticks, y }: { ticks: number[]; y: (v: number) => number }) {
  return (
    <svg className="mg-marks" viewBox="0 0 6 100" preserveAspectRatio="none" aria-hidden="true">
      {ticks.map((t, i) => (
        <line key={t} x1={0} x2={i % 2 ? 3 : 6} y1={y(t)} y2={y(t)} />
      ))}
    </svg>
  );
}

const placeStyle = (place: LimitPlace | undefined) => {
  if (!place || place.align === 'right') return { right: 0 };
  if (place.align === 'left') return { left: LABEL_INSET };
  return { left: `${place.at * 100}%`, transform: 'translateX(-50%)' };
};

function Plot({ row, n, sel }: { row: MeteogramRow; n: number; sel: number }) {
  const clip = useId();
  const height = plotHeight(row);
  const y = scaleLinear<number>({ domain: row.domain, range: [100, 0] });
  const x = (i: number) => ((i + 0.5) / n) * 100;
  const main = row.series.find((s) => s.role === 'main');
  const gust = row.series.find((s) => s.role === 'gust');
  const doubtful = row.series.find((s) => s.role === 'setAside');
  // A measured current hour is the dot; the lines start at the forecast that follows it.
  const defined = (p: MeteogramPoint) => p.value !== null && !(p.measured && row.observed);
  const drawn = (s: MeteogramSeries) => s.points.map((p) => (defined(p) ? p.value : null));
  const alone = row.series.flatMap((s) =>
    row.kind === 'bars' ? [] : isolatedHours(drawn(s)).map((points) => ({ s, points })),
  );
  // Every hour with nothing drawn: no value in any of the row's series.
  const present = row.series[0]?.points.map(
    (_, i) => row.series.map((s) => s.points[i]?.value ?? null).find((v) => v !== null) ?? null,
  );
  const gaps = longGaps(present ?? [], GAP_LABEL_HOURS);
  const area = row.id === 'flow' || row.id === 'gaugeHeight';

  const past = row.limits.flatMap((l) =>
    row.series
      .filter((s) => s.metric === l.metric)
      .flatMap((s) =>
        (row.kind === 'bars' ? barsPastLimit : pastLimit)(drawn(s), l.value, l.comparison).map(
          (points) => ({ key: `${l.thresholdId}:${s.role}:${points[0]?.at}`, l, s, points }),
        ),
      ),
  );
  const at = (p: PlotPoint) => `${((p.at / n) * 100).toFixed(3)} ${y(p.value).toFixed(2)}`;
  // Under the line, up to the lowest maximum it has: what is past that is hatched instead.
  const caps = row.limits.filter((l) => l.comparison === 'max').map((l) => y(l.value));
  const capTop = Math.max(0, ...caps);

  const placement = {
    limits: row.limits,
    series: row.series.map((s) => ({ metric: s.metric, values: drawn(s) })),
    heightPx: height,
    y: (v: number) => (y(v) / 100) * height,
  };
  const places = placeLimitLabels(placement);
  // Halfway up, or in the half away from a limit's line and label.
  const gapTop =
    [50, 22, 78].find((t) => row.limits.every((l) => Math.abs(y(l.value) - t) > 26)) ?? 50;
  const scaleNumber = (v: number) => Math.round(v).toLocaleString('en-US');

  return (
    <>
      <svg className="mg-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {row.kind === 'band' && main && gust && (
          <Area<MeteogramPoint>
            data={main.points}
            defined={(p, i) => defined(p) && gust.points[i]?.value !== null}
            x={(_, i) => x(i)}
            y0={(p) => y(p.value ?? 0)}
            y1={(_, i) => y(gust.points[i]?.value ?? 0)}
            className="mg-gust-band"
          />
        )}
        {area && main && (
          <>
            <clipPath id={clip}>
              <rect x={0} width={100} y={capTop} height={100 - capTop} />
            </clipPath>
            <Area<MeteogramPoint>
              data={main.points}
              defined={defined}
              x={(_, i) => x(i)}
              y0={100}
              y1={(p) => y(p.value ?? 0)}
              clipPath={`url(#${clip})`}
              className="mg-area"
            />
          </>
        )}
        {row.kind === 'bars' &&
          main?.points.map((p, i) =>
            p.value ? (
              <rect
                key={p.time}
                className="mg-bar"
                x={(i / n) * 100 + 0.15}
                width={100 / n - 0.3}
                y={y(p.value)}
                height={100 - y(p.value)}
              />
            ) : null,
          )}
      </svg>
      {/* Hatching is a box cut to shape, because a pattern inside the stretched SVG would stretch
          with it. Every box starts at the plot's corner, so the stripes line up. */}
      {past.map(({ key, l, points }) => {
        const first = points[0];
        const last = points.at(-1);
        if (!first || !last) return null;
        const edge = [
          ...points,
          { at: last.at, value: l.value },
          { at: first.at, value: l.value },
        ].map((p) => at(p).replace(' ', '% '));
        return (
          <span
            key={key}
            className="mg-past"
            style={{ clipPath: `polygon(${edge.join('%, ')}%)` }}
          />
        );
      })}
      <svg className="mg-svg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {row.kind === 'band' && gust && (
          <LinePath<MeteogramPoint>
            data={gust.points}
            defined={defined}
            x={(_, i) => x(i)}
            y={(p) => y(p.value ?? 0)}
            className="mg-line mg-line-gust"
          />
        )}
        {doubtful && (
          <LinePath<MeteogramPoint>
            data={doubtful.points}
            defined={(p) => p.value !== null}
            x={(_, i) => x(i)}
            y={(p) => y(p.value ?? 0)}
            className="mg-line mg-line-set-aside"
          />
        )}
        {row.kind !== 'bars' && main && (
          <LinePath<MeteogramPoint>
            data={main.points}
            defined={defined}
            x={(_, i) => x(i)}
            y={(p) => y(p.value ?? 0)}
            className={`mg-line mg-line-${row.id}`}
          />
        )}
        {alone.map(({ s, points }) => (
          <path
            key={`${s.role}:${points[0]?.at}`}
            d={`M${points.map(at).join('L')}`}
            className={`mg-line${s.role === 'gust' ? ' mg-line-gust' : ''}`}
          />
        ))}
        {past.map(({ key, s, points }) => (
          <path
            key={key}
            d={`M${points.map(at).join('L')}`}
            className={`mg-line mg-line-past${s.role === 'setAside' ? ' mg-line-set-aside' : ''}`}
          />
        ))}
      </svg>
      <ScaleMarks ticks={y.ticks(Math.max(4, Math.round(height / 14)))} y={y} />
      <span className="mg-sel" style={{ left: `${x(sel)}%` }} />
      {row.limits.map((l, i) => (
        <div key={l.thresholdId} className="mg-limit" style={{ top: `${y(l.value)}%` }}>
          <span
            className={`mg-limit-label mg-limit-label-${places[i]?.side ?? 'above'}`}
            style={placeStyle(places[i])}
          >
            {l.label}
          </span>
        </div>
      ))}
      {row.kind === 'bars' ? (
        <span className="mg-scale mg-scale-over">100%</span>
      ) : (
        <>
          {scaleClear('top', placement, places) && (
            <span className="mg-scale">{scaleNumber(row.domain[1])}</span>
          )}
          {scaleClear('bottom', placement, places) && (
            <span className="mg-scale mg-scale-bottom">{scaleNumber(row.domain[0])}</span>
          )}
        </>
      )}
      {gaps.map((g) => (
        <span
          key={g.from}
          className="mg-gap"
          style={{ left: pct((g.from + g.to) / 2, n), top: `${gapTop}%` }}
        >
          no value
        </span>
      ))}
      {row.observed && (
        <>
          <span
            className="mg-dot"
            style={{ left: pct(row.observed.at, n), top: `${observedTop(row, y)}%` }}
          />
          {/* On screen only when the dot is off the scale or at odds with the forecast. Otherwise
              the selected hour and the current conditions below give the measurement. */}
          <span
            className={row.observed.offScale || doubtful ? 'mg-dot-label' : 'visually-hidden'}
            style={{ left: pct(row.observed.at, n), top: `${observedTop(row, y)}%` }}
          >
            {row.observed.label}
          </span>
        </>
      )}
    </>
  );
}

const Notes = ({ notes }: Pick<Readout, 'notes'>) =>
  notes.map((note, i) => (
    // The space after each lets the line break between notes, never inside one.
    <Fragment key={note.text}>
      <span className={`mg-note${note.tone ? ` mg-note-${note.tone}` : ''}`}>
        {note.text}
        {i < notes.length - 1 && <span className="mg-note-dot"> ·</span>}
      </span>{' '}
    </Fragment>
  ));

// The row's name and its value for the selected hour, above the plot so they cover no line.
function RowHead({ row, sel }: { row: MeteogramRow; sel: number }) {
  if (row.kind === 'message') {
    return (
      <div className="mg-head">
        <span className="mg-name">{row.label}</span>
        <p className="mg-message">{row.message}</p>
      </div>
    );
  }
  const readout = row.readouts[sel];
  // The longest notes of any hour, invisible, hold the space, so choosing another hour
  // doesn't move the page.
  const longest = row.readouts.reduce((a, b) =>
    readoutText({ value: '', notes: b.notes }).length >
    readoutText({ value: '', notes: a.notes }).length
      ? b
      : a,
  );
  return (
    <div className="mg-head">
      <span className="mg-name">{row.label}</span>
      <span className="mg-value">{readout?.value}</span>
      {row.sub && <span className="mg-sub">{row.sub}</span>}
      {longest.notes.length > 0 && (
        <span className="mg-notes">
          <span>{readout && <Notes notes={readout.notes} />}</span>
          <span className="mg-notes-space" aria-hidden="true">
            <Notes notes={longest.notes} />
          </span>
        </span>
      )}
    </div>
  );
}

/** The chart. The selected hour is held outside it, shared with the day bars and the map. */
export function Meteogram({
  model,
  hour,
  onChoose,
}: {
  model: MeteogramModel;
  hour: number;
  onChoose: (hour: number) => void;
}) {
  const n = model.hours.length;
  const gesture = useHourGesture<HTMLDivElement>((share) =>
    onChoose(Math.min(n - 1, Math.floor(share * n))),
  );
  // The chip can cover its own day's name, so it says the weekday too.
  const weekday = model.days.findLast((d) => d.at <= hour)?.label.split(' ')[0];
  const chip = {
    text: [weekday, model.hours[hour]?.clock].filter(Boolean).join(' '),
    at: (hour + 0.5) / n,
  };
  const nights = model.light.filter((b) => b.light === 'night');

  return (
    <div className="meteogram">
      <div className="mg-chart">
        <div className="mg-axis">
          {model.days.map((d) => (
            <span
              key={d.at}
              className={`mg-day${chipCovers(chip, d.at / n, NARROWEST_PLOT) ? ' mg-day-near' : ''}${chipCovers(chip, d.at / n, WIDE_PLOT) ? ' mg-day-near-wide' : ''}`}
              style={{ left: pct(d.at, n) }}
            >
              {d.label}
            </span>
          ))}
          <span
            className="mg-sel-time"
            style={{
              left: `${chip.at * 100}%`,
              transform: `translateX(-${chip.at * 100}%)`, // stays inside at the ends
            }}
          >
            {chip.text}
          </span>
        </div>

        {model.rows.map((row, index) => (
          <div key={row.id} className="mg-row" data-row={row.id}>
            <div className="mg-nights">
              {nights.map((b) => (
                <span
                  key={b.from}
                  // A night cut off by the end of the forecast runs on to the row's edge.
                  className={`mg-night${b.from <= 0 ? ' mg-night-first' : ''}${b.to >= n ? ' mg-night-last' : ''}`}
                  style={{ left: pct(b.from, n), right: pct(n - b.to, n) }}
                />
              ))}
            </div>
            <RowHead row={row} sel={hour} />
            {row.arrows && (
              <div className="mg-arrows" aria-hidden="true">
                {row.arrows.map((a) => (
                  <svg
                    key={a.index}
                    className="mg-arrow"
                    viewBox="0 0 12 14"
                    aria-hidden="true"
                    style={{
                      left: `${((a.index + 0.5) / n) * 100}%`,
                      transform: `rotate(${(a.degrees + 180) % 360}deg)`,
                    }}
                  >
                    <path d="M6 13V1M2 5L6 1L10 5" />
                  </svg>
                ))}
              </div>
            )}
            {row.kind !== 'message' && (
              <div className="mg-plot" style={{ height: plotHeight(row) }}>
                <Plot row={row} n={n} sel={hour} />
              </div>
            )}
            {index === model.rows.length - 1 && (
              <div className="mg-ticks">
                {model.ticks.map((t) => (
                  <span key={t.at} className="mg-tick" style={{ left: pct(t.at, n) }}>
                    {t.label}
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}

        <div className="mg-pointer" {...gesture} aria-hidden="true" />
      </div>
    </div>
  );
}
