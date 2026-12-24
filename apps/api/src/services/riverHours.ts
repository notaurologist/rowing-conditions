import {
  disqualifyingQualifiers,
  type ForecastPoint,
  type Metric,
  maxAgeHours,
  type Reading,
  type ValueProvenance,
} from '@rowing/core';

const HOUR = 3_600_000;

// Above this difference from the latest flow measurement, relative to the measurement, the
// flow forecast for that hour is set aside (#82). Flow moves less than 20% within an hour
// 90% of the time at Montague, and the forecast there was found about 50% low.
export const FORECAST_DISAGREEMENT = 0.25;

// A new forecast starts an hour or more after it's issued, so it has no value for the latest
// reading's hour. The reading is compared with the forecast's first step instead when that step is
// within this many hours of the reading (#169, decision 0037).
export const FIRST_STEP_HOURS = 3;

export type RiverHour = Pick<ForecastPoint, 'values' | 'provenance'>;

type ForecastedMetric = 'flow' | 'gaugeHeight';

function latestByMetric(readings: readonly Reading[]): Map<Metric, Reading> {
  const latest = new Map<Metric, Reading>();
  for (const r of readings) {
    const current = latest.get(r.metric);
    if (current === undefined || r.observedAt > current.observedAt) latest.set(r.metric, r);
  }
  return latest;
}

function fromObservation(r: Reading): { value: number | null; provenance: ValueProvenance } {
  return {
    value: r.value,
    provenance: {
      kind: 'observation',
      asOf: r.observedAt,
      source: r.source,
      ...(r.sourceRef ? { sourceRef: r.sourceRef } : {}),
      ...(r.qualifiers ? { qualifiers: r.qualifiers } : {}),
    },
  };
}

export interface FlowDisagreement {
  measured: number; // m³/s
  measuredAt: string;
  // The forecast for the measurement's hour, or its first step when it starts later (#169), m³/s.
  forecastForMeasurement: number;
  issuedAt: string; // the forecast's issue time
}

// The latest flow reading, usable or not, if it's from the first hour or the one before, as for the
// current hour (#75); an older one says nothing about the forecast now.
function recentFlow(
  firstHour: string,
  latest: ReadonlyMap<Metric, Reading>,
): { reading: Reading; usable: boolean } | undefined {
  const reading = latest.get('flow');
  if (!reading || Date.parse(reading.observedAt) < Date.parse(firstHour) - HOUR) return undefined;
  const flagged = reading.qualifiers?.some((q) => disqualifyingQualifiers.includes(q)) ?? false;
  return { reading, usable: reading.value !== null && !flagged };
}

// The forecast point to compare with a reading taken at `at`: the one for its hour or, when the
// flow forecast starts later than that, its first step if that is close enough (#169).
function pointToCompare(forecast: readonly ForecastPoint[], at: number): ForecastPoint | undefined {
  const hour = Math.floor(at / HOUR) * HOUR;
  const first = forecast.find((p) => p.provenance.flow !== undefined);
  if (first && Date.parse(first.time) > hour) {
    return Date.parse(first.time) - at <= FIRST_STEP_HOURS * HOUR ? first : undefined;
  }
  return forecast.find((p) => Date.parse(p.time) === hour);
}

// The evidence when the flow forecast is more than FORECAST_DISAGREEMENT away from the latest flow
// measurement (#82). Only a recent, usable measurement counts. Undefined when they agree or can't
// be compared.
export function flowDisagreement(
  firstHour: string,
  forecast: readonly ForecastPoint[],
  latestReadings: readonly Reading[],
): FlowDisagreement | undefined {
  const recent = recentFlow(firstHour, latestByMetric(latestReadings));
  const measured = recent?.reading;
  if (!recent?.usable || !measured || measured.value === null) return undefined;
  const point = pointToCompare(forecast, Date.parse(measured.observedAt));
  const value = point?.values.flow;
  const provenance = point?.provenance.flow;
  if (value === undefined || value === null || !provenance) return undefined;
  if (Math.abs(value - measured.value) <= FORECAST_DISAGREEMENT * measured.value) return undefined;
  return {
    measured: measured.value,
    measuredAt: measured.observedAt,
    forecastForMeasurement: value,
    issuedAt: provenance.asOf,
  };
}

// River values for each hour (ARCHITECTURE.md, "Maximum ages"):
// - Flow and gauge height come from the forecast where it has them. Hours after the last
//   forecast step are missing.
// - Otherwise the latest observation stands in for hours that start within its maximum age
//   (3 hours) of it. Later hours have no value, withheld as 'noForecast' (#117).
// - A flow forecast more than 25% from the latest measurement is set aside (#82), and flow is
//   withheld as 'forecastDisagrees' for every hour; the reading isn't held (#144). The current
//   hour still gets the measurement (withLatestMeasurements).
// - When the latest flow reading is recent but flagged or null, it can't confirm the forecast, so
//   forecast flow is marked unconfirmed (#169). An older reading, or none, marks nothing.
// - Water temperature is always the latest observation.
// A metric with neither is left out, so evaluation treats it as having no source.
export function riverHours(
  times: readonly string[],
  forecast: readonly ForecastPoint[],
  latestReadings: readonly Reading[],
): RiverHour[] {
  const latest = latestByMetric(latestReadings);
  const forecastByTime = new Map(forecast.map((p) => [Date.parse(p.time), p]));
  const spans = new Map<ForecastedMetric, { first: number; last: number; asOf: ValueProvenance }>();
  for (const metric of ['flow', 'gaugeHeight'] as const) {
    const covered = forecast.filter((p) => p.provenance[metric] !== undefined);
    const first = covered[0];
    const last = covered.at(-1);
    const provenance = first?.provenance[metric];
    if (first && last && provenance) {
      spans.set(metric, {
        first: Date.parse(first.time),
        last: Date.parse(last.time),
        asOf: provenance,
      });
    }
  }

  if (flowDisagreement(times[0] ?? '', forecast, latestReadings)) spans.delete('flow');
  const recent = recentFlow(times[0] ?? '', latest);
  const unconfirmed = recent !== undefined && !recent.usable;
  const setAside = !spans.has('flow') && forecast.some((p) => p.provenance.flow !== undefined);

  return times.map((time) => {
    const hour: RiverHour = { values: {}, provenance: {} };
    const ms = Date.parse(time);
    const set = (metric: Metric, value: number | null, provenance: ValueProvenance) => {
      hour.values[metric] = value;
      hour.provenance[metric] = provenance;
    };

    for (const metric of ['flow', 'gaugeHeight'] as const) {
      const span = spans.get(metric);
      const observation = latest.get(metric);
      if (span && ms >= span.first) {
        const point = forecastByTime.get(ms);
        const provenance = point?.provenance[metric];
        if (point && provenance && ms <= span.last) {
          const value = point.values[metric] ?? null;
          const mark = metric === 'flow' && unconfirmed && value !== null;
          set(metric, value, mark ? { ...provenance, unconfirmed: true } : provenance);
        } else {
          // After the forecast ends, or a gap in it: missing, never the observation.
          const { interpolated: _, ...base } = span.asOf;
          set(metric, null, base);
        }
      } else if (observation) {
        const { value, provenance } = fromObservation(observation);
        // A set-aside forecast means the river is moving in ways the forecast doesn't capture, so
        // the reading isn't held at all; the current hour still gets it as a measurement (#144).
        const heldUntil =
          metric === 'flow' && setAside
            ? Number.NEGATIVE_INFINITY
            : Date.parse(observation.observedAt) + maxAgeHours[metric].observation * HOUR;
        if (ms < heldUntil) {
          set(metric, value, provenance);
        } else {
          const withheld = metric === 'flow' && setAside ? 'forecastDisagrees' : 'noForecast';
          // The set-aside forecast travels with the hour, for "probably within" (decision 0020).
          const doubted = withheld === 'forecastDisagrees' ? forecastByTime.get(ms) : undefined;
          const doubtedValue = doubted?.values.flow;
          const doubtedAsOf = doubted?.provenance.flow?.asOf;
          set(metric, null, {
            ...provenance,
            withheld,
            ...(typeof doubtedValue === 'number' && doubtedAsOf
              ? { setAside: { value: doubtedValue, asOf: doubtedAsOf } }
              : {}),
          });
        }
      }
    }

    const water = latest.get('waterTemp');
    if (water) {
      const { value, provenance } = fromObservation(water);
      set('waterTemp', value, provenance);
    }
    return hour;
  });
}
