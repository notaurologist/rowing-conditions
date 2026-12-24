import { NARROWEST_PLOT, WIDE_PLOT } from './chartGeometry.ts';
import {
  barLabel,
  clockShare,
  type DayBar,
  type DayBarsModel,
  type DayRow,
  hourAt,
  markAt,
} from './dayBars.ts';
import { useHourGesture } from './hourGesture.ts';
import type { MeteogramModel } from './meteogramModel.ts';

// Under the headline: each day's rowing hours as a bar, and the selected hour in words. The hour
// is shared with the chart and the map, so it is held above them (TimelineSection).

const percent = (share: number) => `${share * 100}%`;

// A chip near either end slides along its own width, so it stays inside.
const slide = (share: number) => ({
  left: percent(share),
  transform: `translateX(-${percent(share)})`,
});

function Bar({
  bar,
  clock,
  mark,
}: {
  bar: DayBar;
  clock: DayBarsModel['clock'];
  mark: number | null;
}) {
  const from = clockShare(clock, bar.from);
  // Worked out for a phone and for the wide layout; features.css shows the one that applies.
  const labels = (
    [
      ['narrow', NARROWEST_PLOT],
      ['wide', WIDE_PLOT],
    ] as const
  ).flatMap(([size, width]) => {
    const label = barLabel(bar, clock, mark, width);
    return label ? [{ size, ...label }] : [];
  });
  return (
    <>
      <span
        className={`day-bar day-bar-${bar.status}`}
        style={{ left: percent(from), width: percent(clockShare(clock, bar.to) - from) }}
      />
      {labels.map((l) => (
        <span
          key={l.size}
          className={`day-bar-label day-bar-label-${l.size} day-bar-label-${bar.status}`}
          style={{ left: percent(clockShare(clock, l.at)) }}
        >
          {l.text}
        </span>
      ))}
    </>
  );
}

function Day({
  day,
  model,
  mark,
  markLabel,
  onChoose,
}: {
  day: DayRow;
  model: DayBarsModel;
  mark: number | null; // the selected hour on this day's clock, if it is on it
  markLabel: string;
  onChoose: (hour: number) => void;
}) {
  const { clock } = model;
  const gesture = useHourGesture<HTMLDivElement>((share) => {
    const hour = hourAt(model, day.date, share);
    if (hour !== null) onChoose(hour);
  });
  return (
    <li className={`day${day.now === undefined ? '' : ' day-today'}`}>
      <div className="day-hours" {...gesture}>
        <p className="day-head">
          <span className="day-name">
            {day.name}
            {day.note && <span className="day-note"> {day.note}</span>}
          </span>{' '}
          {/* Non-breaking spaces, so a time like "2 PM" never splits across lines. */}
          <span className={`day-result${day.has ? '' : ' day-result-none'}`}>
            {day.result.replace(/ (?=[AP]M\b)/g, '\u00a0')}
          </span>
        </p>
        <span className="visually-hidden">{day.bars.map((b) => b.words).join('; ')}.</span>
        <div className="day-track" aria-hidden="true">
          {day.now !== undefined && (
            <>
              <span className="day-now-word" style={slide(clockShare(clock, day.now))}>
                now
              </span>
              <span className="day-now" style={{ left: percent(clockShare(clock, day.now)) }} />
            </>
          )}
          {clock.ticks.map((t) => (
            <span
              key={t.at}
              className="day-tick"
              style={{ left: percent(clockShare(clock, t.at)) }}
            />
          ))}
          {day.bars.map((bar) => (
            <Bar key={bar.from} bar={bar} clock={clock} mark={mark} />
          ))}
          {mark !== null && (
            <>
              <span className="day-mark" style={{ left: percent(clockShare(clock, mark)) }} />
              <span className="day-mark-time" style={slide(clockShare(clock, mark))}>
                {markLabel}
              </span>
            </>
          )}
        </div>
      </div>
    </li>
  );
}

function Step({ by, hour, last, onChoose }: Record<'by' | 'hour' | 'last', number> & Choose) {
  const next = hour + by;
  return (
    <button
      type="button"
      className="hour-step"
      aria-label={by < 0 ? 'Hour earlier' : 'Hour later'}
      disabled={next < 0 || next > last}
      onClick={() => onChoose(next)}
    >
      <svg viewBox="0 0 12 20" aria-hidden="true">
        <path d={by < 0 ? 'M10 2L2 10L10 18' : 'M2 2L10 10L2 18'} />
      </svg>
    </button>
  );
}

interface Choose {
  onChoose: (hour: number) => void;
}

export function DayBars({
  model,
  hours,
  hour,
  onChoose,
}: {
  model: DayBarsModel;
  hours: MeteogramModel['hours'];
  hour: number;
} & Choose) {
  const picked = hours[hour];
  if (!picked) return null;
  const status = model.statuses[hour];
  const mark = markAt(model, hour);
  const { clock, days } = model;
  const last = hours.length - 1;
  // Fog shows when forecast or unknown; "no fog forecast" would be noise here.
  const sky = [
    picked.light,
    ...(picked.fog.state === 'none' ? [] : [`${picked.fog.text.toLowerCase()} (NWS)`]),
  ].join(' · ');

  return (
    <div className="days">
      {days.length > 0 && (
        <>
          <ul className="day-list" aria-label="Each day’s hours">
            {days.map((day) => (
              <Day
                key={day.date}
                day={day}
                model={model}
                mark={mark?.date === day.date ? mark.at : null}
                markLabel={picked.clock}
                onChoose={onChoose}
              />
            ))}
          </ul>
          <div className="day-clock" aria-hidden="true">
            {clock.ticks.map((t) => (
              <span
                key={t.at}
                className={t.at === clock.from ? 'at-start' : t.at === clock.to ? 'at-end' : ''}
                style={{ left: percent(clockShare(clock, t.at)) }}
              >
                {t.label}
              </span>
            ))}
          </div>
        </>
      )}
      <div className="hour-line">
        <Step by={-1} hour={hour} last={last} onChoose={onChoose} />
        <p>
          <span>
            <b>{picked.label}</b>
            {status && `, ${status}`}
          </span>
          <span className="hour-sky">{sky}</span>
        </p>
        <Step by={1} hour={hour} last={last} onChoose={onChoose} />
        {/* For the keyboard and VoiceOver. It lies unseen over the words, which show its value. */}
        <input
          type="range"
          aria-label="Hour"
          aria-valuetext={`${[picked.label, status].filter(Boolean).join(', ')}. ${sky}`}
          min={0}
          max={last}
          step={1}
          value={hour}
          onChange={(e) => onChoose(Number(e.target.value))}
        />
      </div>
    </div>
  );
}
