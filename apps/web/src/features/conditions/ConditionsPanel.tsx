import type { DisplaySystem } from '@rowing/core';
import type { Conditions } from '../../lib/api.ts';
import { formatAge, formatTime } from '../../lib/format.ts';
import {
  alertsNote,
  alertTimes,
  type ConditionRow,
  conditionRows,
  measuredGroups,
  sourceNotices,
  todaysDaylight,
} from './conditionRows.ts';

/** The "Weather alerts" heading, which the line under the headline links to. */
export const ALERTS_HEADING_ID = 'weather-alerts';

interface Props {
  conditions: Conditions;
  units: DisplaySystem;
  now: string;
  gaugeRef?: string | undefined; // the gauge the location was saved with
  waterTempNeeded?: boolean; // a rule set has a water or combined temperature limit
}

// Beside the words, never instead of them.
const TREND_SYMBOLS = { rising: '↑', falling: '↓', stable: '→', unknown: '?' } as const;

function Row({ row }: { row: ConditionRow }) {
  return (
    <li className="reading">
      <span className="reading-label">{row.label}</span>{' '}
      {row.state === 'value' ? (
        <span className="reading-value">
          <span className="reading-number">{row.value}</span> {row.unit}
        </span>
      ) : (
        <span className="reading-missing">{row.message}</span>
      )}
      {row.trend && (
        <span className="reading-trend">
          <span aria-hidden="true">{TREND_SYMBOLS[row.trend.direction]} </span>
          {row.trend.text}
        </span>
      )}
      {row.notes.map((note) => (
        <span key={note} className="reading-note">
          {note}
        </span>
      ))}
    </li>
  );
}

// The source and time of every reading, on a tap (decision 0040). What can't wait for a tap is in
// each row's notes.
function Measured({
  rows,
  conditions,
  now,
}: {
  rows: readonly ConditionRow[];
  conditions: Conditions;
  now: string;
}) {
  const { timezone: zone, place } = conditions.location;
  const groups = measuredGroups(rows, now, zone);
  if (groups.length === 0) return null;
  return (
    <details className="measured">
      <summary>Where and when these were measured</summary>
      <dl>
        {groups.map((g) => (
          <div key={g.labels.join()}>
            <dt>{g.labels.join(', ')}</dt>
            <dd>
              {g.source}. {g.when}.
              {g.qualifiers.length > 0 && ` Marked by the source: ${g.qualifiers.join(', ')}.`}
            </dd>
          </div>
        ))}
      </dl>
      <p>
        {place ? `Near ${place}. ` : ''}
        Times are local to the location{zone ? ` (${zone})` : ''}.
      </p>
    </details>
  );
}

function Daylight({ conditions, now }: { conditions: Conditions; now: string }) {
  const today = todaysDaylight(conditions, now);
  const zone = conditions.location.timezone;
  if (!today) return <p>Sunrise and sunset aren't available for today.</p>;
  if (today.sun === 'alwaysUp') return <p>The sun doesn't set today.</p>;
  if (today.sun === 'alwaysDown') return <p>The sun doesn't rise today.</p>;
  const time = (t: string | null) => (t ? formatTime(t, now, zone) : 'none');
  return (
    <dl className="daylight">
      <div>
        <dt>Civil dawn</dt>
        <dd>{time(today.civilDawn)}</dd>
      </div>
      <div>
        <dt>Sunrise</dt>
        <dd>{time(today.sunrise)}</dd>
      </div>
      <div>
        <dt>Sunset</dt>
        <dd>{time(today.sunset)}</dd>
      </div>
      <div>
        <dt>Civil dusk</dt>
        <dd>{time(today.civilDusk)}</dd>
      </div>
    </dl>
  );
}

function Alerts({ conditions, now }: { conditions: Conditions; now: string }) {
  const note = alertsNote(conditions, now);
  if (conditions.alerts.length === 0) return <p>{note}</p>;
  const zone = conditions.location.timezone;
  return (
    <>
      <p className={conditions.alertsStatus.status === 'ok' ? 'reading-meta' : undefined}>{note}</p>
      <ul className="alerts">
        {conditions.alerts.map((alert) => (
          <li key={alert.id} className="notice">
            <strong>{alert.event}</strong> <span className="tag">Severity: {alert.severity}</span>
            {alert.headline && <p>{alert.headline}</p>}
            <p className="reading-meta">{alertTimes(alert, now, zone)}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

export function ConditionsPanel({
  conditions,
  units,
  now,
  gaugeRef,
  waterTempNeeded = false,
}: Props) {
  const rows = conditionRows(conditions, { units, now, waterTempNeeded, gaugeRef });
  const notices = sourceNotices(conditions);
  return (
    <section className="conditions" aria-labelledby="conditions-heading">
      <h2 id="conditions-heading">Current conditions</h2>
      {notices.map((n) => (
        <p key={n.source} role="alert" className="notice notice-error">
          {n.status === 'error' ? (
            <>
              <strong>Couldn't reach {n.name}.</strong> Its values are missing below.
            </>
          ) : (
            <>
              <strong>Couldn't reach {n.name}.</strong> Showing its last data
              {n.fetchedAt ? `, fetched ${formatAge(n.fetchedAt, now)}` : ''}.
            </>
          )}
          {n.message ? ` (${n.message})` : ''}
        </p>
      ))}

      <ul className="readings">
        {rows.map((row) => (
          <Row key={row.metric} row={row} />
        ))}
      </ul>
      <Measured rows={rows} conditions={conditions} now={now} />

      <h3>Daylight today</h3>
      <Daylight conditions={conditions} now={now} />

      {/* The alerts line under the headline links here; tabIndex lets it take focus too. */}
      <h3 id={ALERTS_HEADING_ID} tabIndex={-1}>
        Weather alerts
      </h3>
      <Alerts conditions={conditions} now={now} />
    </section>
  );
}
