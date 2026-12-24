import type { DisplaySystem, Metric, RiverShape, SavedLocation } from '@rowing/core';
import { lazy, Suspense, useState } from 'react';
import { ErrorBoundary } from '../../components/ErrorBoundary.tsx';
import { MapLoadProblem } from '../../components/MapLoadProblem.tsx';
import type { Conditions } from '../../lib/api.ts';
import { metricName } from '../../lib/format.ts';
import { unreachedMetrics } from '../../lib/gaugeStatus.ts';
import { loadOnDemand } from '../../lib/loadOnDemand.ts';
import { DayBars } from './DayBars.tsx';
import { dayBarsModel } from './dayBars.ts';
import type { LocationEvaluation } from './evaluateLocation.ts';
import { Meteogram } from './Meteogram.tsx';
import { meteogramModel, readoutHour } from './meteogramModel.ts';
import { RiverMap } from './RiverMap.tsx';

const WindMap = lazy(() => loadOnDemand('WindMap', () => import('./WindMap.tsx')));

interface Props {
  conditions: Conditions;
  location: SavedLocation;
  evaluated: LocationEvaluation | null; // the selected rule set: its days and limits are drawn
  alongside?: readonly LocationEvaluation[]; // every attached rule set, for the notices
  units: DisplaySystem;
  now: string;
  river?: RiverShape | null | 'loading'; // null: none is mapped, or it couldn't be loaded
}

export function TimelineSection({
  conditions,
  location,
  evaluated,
  alongside,
  units,
  now,
  river = null,
}: Props) {
  const all = alongside ?? (evaluated ? [evaluated] : []);
  const missing = (e: LocationEvaluation | null) =>
    unreachedMetrics(conditions, location.gaugeRef, e);
  const unreached = missing(evaluated);
  const model = meteogramModel({ conditions, location, units, now, evaluated, unreached });
  const days = dayBarsModel({
    conditions,
    forecast: evaluated?.forecast ?? conditions.forecast,
    evaluated,
    lat: location.lat,
    lon: location.lon,
    now,
    unreached,
  });
  // The selected hour, for the day bars, the chart and the map alike. Kept by its time, so it stays
  // on that hour when new data moves the hours along (#177).
  const [chosen, setChosen] = useState<string | null>(null);
  const hour = readoutHour(model, chosen);
  const choose = (index: number) => setChosen(model.hours[index]?.time ?? null);
  const picked = model.hours[hour];

  return (
    <section className="timeline" aria-labelledby="timeline-heading">
      <h2 id="timeline-heading" className="visually-hidden">
        The next 48 hours
      </h2>

      <DayBars model={days} hours={model.hours} hour={hour} onChoose={choose} />

      {all.length === 0 && (
        <p className="hint">
          No rule set is attached to this location, so hours aren’t compared against limits.
        </p>
      )}
      {all
        .filter((e) => !e.timeline.hasLimits)
        .map((e) => (
          <p key={e.ruleSet.id} className="hint">
            {e.ruleSet.name} has no limits for {e.boatClassName} yet, so hours aren’t compared
            against its limits.
          </p>
        ))}
      {all.flatMap((e) =>
        (e.timeline.unavailableMetrics as Metric[]).map((m) => (
          <p key={`${e.ruleSet.id}:${m}`} className="notice">
            {missing(e).includes(m)
              ? `${e.ruleSet.name}’s ${metricName(m)} limit can’t be checked now: the gauge couldn’t be reached.`
              : `${e.ruleSet.name}’s ${metricName(m)} limit can’t be checked here: no source at this location reports ${metricName(m)}.`}
          </p>
        )),
      )}

      {picked ? (
        <>
          <Meteogram model={model} hour={hour} onChoose={choose} />
          <ErrorBoundary
            fallback={
              <MapLoadProblem>
                The rest of this page still works. Reloading may bring the map back.
              </MapLoadProblem>
            }
          >
            {river === 'loading' ? (
              <div className="river-frame map-loading">Loading map…</div>
            ) : river ? (
              <RiverMap
                key={location.id}
                shape={river}
                location={location}
                wind={picked.wind}
                label={picked.label}
                units={units}
              />
            ) : (
              <Suspense fallback={<div className="wind-map-frame map-loading">Loading map…</div>}>
                <WindMap
                  lat={location.lat}
                  lon={location.lon}
                  wind={picked.wind}
                  label={picked.label}
                />
              </Suspense>
            )}
          </ErrorBoundary>
        </>
      ) : (
        <p>No forecast values are available for this location.</p>
      )}
    </section>
  );
}
