import type { GaugeRef } from '@rowing/core';
import type { Conditions } from '../../lib/api.ts';
import { gaugeId, tidyGaugeName } from '../../lib/format.ts';
import { gaugeUnreached } from '../../lib/gaugeStatus.ts';
import { ALERTS_HEADING_ID } from '../conditions/ConditionsPanel.tsx';
import type { LocationEvaluation } from '../timeline/evaluateLocation.ts';
import { alertsLine } from './alertsLine.ts';
import { headlineParts, summaryModel } from './summaryModel.ts';

// The top of the main screen: the answer as the page's heading, why it is only
// probable, and any NWS alerts by name.
function ownGauge(conditions: Conditions, gaugeRef: string | undefined): string {
  if (!gaugeRef) return 'Weather only, no gauge';
  const id = gaugeId(gaugeRef as GaugeRef);
  return gaugeUnreached(conditions, gaugeRef) ? `Couldn’t reach the gauge (${id})` : id;
}

export function Summary({
  conditions,
  evaluated,
  alongside,
  now,
  gaugeRef,
  onEditLimits,
}: {
  conditions: Conditions;
  evaluated: LocationEvaluation | null;
  alongside?: readonly LocationEvaluation[];
  now: string;
  gaugeRef?: string | undefined; // the gauge the location was saved with
  onEditLimits: () => void;
}) {
  const summary = summaryModel({ conditions, evaluated, alongside, now });
  const { lead, main, rest } = headlineParts(summary.headline);
  const alerts = alertsLine(conditions, now);
  // Where the answer's flow comes from: the rule set's own gauge, else the location's.
  const place =
    evaluated?.flowGauge?.name ??
    (conditions.gauge ? tidyGaugeName(conditions.gauge.name) : ownGauge(conditions, gaugeRef));
  const rules = evaluated ? `${evaluated.ruleSet.name}, ${evaluated.boatClassName}` : null;

  return (
    <section className="summary" aria-labelledby="summary-heading">
      <div className="summary-answer">
        <p className="summary-context">
          {place}
          {rules && ` · ${rules}`}
        </p>
        {/* Non-breaking spaces, so a time like "2 PM" never splits across lines. */}
        <h1 id="summary-heading">
          {lead && (
            <span className="summary-lead">
              {lead}
              <span className="visually-hidden">, </span>
            </span>
          )}
          <span className={lead ? 'summary-time' : undefined}>
            {main.replace(/ (?=[AP]M\b)/g, '\u00a0')}
          </span>
          {rest && <span className="summary-lead"> {rest}</span>}
        </h1>
        {summary.detail.length > 0 && <p className="summary-detail">{summary.detail.join(' ')}</p>}
        {alerts && (
          <a className="summary-alerts" href={`#${ALERTS_HEADING_ID}`}>
            {alerts}
          </a>
        )}
        {summary.caveat && <p className="summary-caveat">{summary.caveat}</p>}
        {summary.others.length > 0 && (
          <ul className="summary-others" aria-label="Other rule sets">
            {summary.others.map((text, i) => (
              // Sentences can repeat when two rule sets share a name; their order doesn't change.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              <li key={i}>{text}</li>
            ))}
          </ul>
        )}
        {!evaluated && (
          <p>
            <button type="button" className="primary" onClick={onEditLimits}>
              Enter your club’s limits
            </button>
          </p>
        )}
      </div>
    </section>
  );
}
