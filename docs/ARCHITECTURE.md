# Architecture

Status: Draft v0.2

Read `PRODUCT.md` and `DOMAIN.md` first. Decisions behind the choices here are recorded in `docs/decisions/`.

## Principles

1. **Business logic never lives only in a client.** Data fetching, normalization, unit conversion, and threshold evaluation live in `apps/api` or `packages/core`. Clients render. This keeps a future native app cheap.
2. **Conditions, not verdicts.** Code and copy never label conditions safe or unsafe. Evaluation results are "within limits" / "outside limits" / "unknown."
3. **Missing or stale data is a first-class state.** Every value carries its source, observation time, and fetch time. Unknown is never silently treated as fine.
4. **Sources are adapters.** Each external data source sits behind an interface and returns the internal format. Adding a country means adding adapters, not changing the core.
5. **SI internally.** All stored and transmitted measurements are SI. Conversion happens at display time. One documented exception: combined air plus water temperature is computed in °F (see `DOMAIN.md`).

## System overview

```
 ┌──────────────┐     ┌──────────────┐
 │   apps/web   │     │ apps/mobile  │  (later, Expo)
 │ React + Vite │     │              │
 └──────┬───────┘     └──────┬───────┘
        │  typed client (hono/client)
        └─────────┬──────────┘
           ┌──────▼──────┐
           │  apps/api   │  Hono on Node
           │  routes     │
           │  services   │──── packages/core (types, units, evaluation)
           │  adapters   │
           └──┬───────┬──┘
              │       │
      ┌───────▼─┐   ┌─▼──────────────────┐
      │Postgres │   │ External sources    │
      │(cache,  │   │ USGS, NWS, NWPS,    │
      │ gauges) │   │ later Open-Meteo, EA│
      └─────────┘   └─────────────────────┘
```

## Repository layout

```
/
├── AGENTS.md               # Agent entry point (CLAUDE.md imports it)
├── CLAUDE.md
├── apps/
│   ├── api/
│   │   ├── src/
│   │   │   ├── routes/      # HTTP layer only: parse input, call services, return output
│   │   │   ├── services/    # Orchestration: cache lookup, adapter calls, merging
│   │   │   ├── adapters/    # One folder per source (usgs/, nws/, ...)
│   │   │   ├── db/          # Drizzle schema, migrations, queries
│   │   │   ├── app.ts       # Hono app and exported AppType; no server, so tests call app.request()
│   │   │   └── index.ts     # Starts the Node server
│   │   └── test/
│   │       └── fixtures/    # Recorded external API responses
│   └── web/
│       └── src/
│           ├── features/    # location-setup/, conditions/, summary/, timeline/, rules/
│           ├── components/  # Shared UI
│           ├── lib/         # API client, storage, formatting
│           └── main.tsx
├── packages/
│   └── core/
│       └── src/
│           ├── types/       # Domain types and Zod schemas
│           ├── units/       # Conversion functions
│           ├── evaluation/  # Threshold evaluation (pure functions)
│           ├── rules/       # Limits as entered (wording, number, unit) to and from thresholds
│           └── daylight/    # Sunrise/sunset and darkness windows
└── docs/
```

## packages/core

Pure TypeScript, no I/O, no framework dependencies. Shared by the API, web app, and future mobile app.

### Domain types (sketch)

```ts
type Metric =
  | 'flow'            // m³/s
  | 'gaugeHeight'     // m
  | 'waterTemp'       // °C
  | 'airTemp'         // °C
  | 'windSpeed'       // m/s
  | 'windGust'        // m/s
  | 'windDirection'   // degrees, meteorological (direction wind comes FROM)
  | 'precipChance'    // 0..1
  | 'combinedTempF'   // °F, computed: airTemp°F + waterTemp°F
  | 'dewPoint';       // °C, NWS forecast; context for fog, never a limit (#42)

interface Reading {
  metric: Metric;
  value: number | null;        // null = source reported no value
  observedAt: string;          // ISO 8601, UTC; for a value taken from a forecast, the hour it's for
  forecastUpdatedAt?: string;  // only for a value taken from a forecast: its update time, which its age is judged by (#164)
  fetchedAt: string;           // ISO 8601, UTC
  source: SourceId;            // e.g. 'usgs', 'nws'
  sourceRef?: string;          // e.g. gauge id 'USGS-01170500'
  qualifiers?: Qualifier[];
}

// Internal qualifier names. Adapters map each source's codes to these.
type Qualifier =
  | 'provisional'
  | 'estimated'
  | 'iceAffected'
  | 'equipmentMalfunction'
  | 'unreliable';    // other codes meaning the value may be wrong, and any unrecognized code

interface ForecastPoint {
  time: string;                // start of hour, ISO 8601, UTC
  values: Partial<Record<Metric, number | null>>;
  provenance: Partial<Record<Metric, ValueProvenance>>;  // absent = no source supplies this metric
  fog?: string | null;         // NWS coverage word ("patchy"), null = no fog forecast, absent = unknown (#42)
  fogEntries?: { kind: 'freezing_fog' | 'ice_fog' | 'fog', coverage: string }[];  // every fog entry, in this order; `fog` is the first one's coverage (#164)
}

interface ValueProvenance {
  kind: 'forecast' | 'observation';  // e.g. flow from NWPS forecast vs latest USGS observation
  asOf: string;                // forecast issue/update time, or observation time; ISO 8601, UTC
  source: SourceId;
  sourceRef?: string;
  interpolated?: boolean;      // e.g. NWPS 6-hourly steps interpolated to hourly
  qualifiers?: Qualifier[];
}

type Unit =
  | 'm3/s' | 'cfs' | 'kcfs'
  | 'm' | 'ft'
  | 'degC' | 'degF'
  | 'm/s' | 'km/h' | 'mph'
  | 'percent';

interface BoatClass {
  id: string;
  name: string;                // user-defined per rule set, e.g. "1x and 2x", "4+ and 8+"
}

interface Threshold {
  id: string;
  metric: Metric;
  comparison: 'min' | 'max';
  boundary: 'inclusive' | 'exclusive';  // inclusive: a value equal to the limit is within
  value: number;               // in the metric's internal unit
  enteredUnit: Unit;           // unit the user typed it in; comparisons happen in this unit
  boatClassIds?: string[];     // undefined = applies to every class in the rule set
}

// Optional hard window, only for clubs that forbid rowing outside it. Light is otherwise context, not a limit.
interface DaylightWindow {
  minutesBeforeSunrise: number;
  minutesAfterSunset: number;
}

interface RuleSet {
  id: string;
  name: string;                // e.g. "Club A rules"; used in UI copy
  boatClasses: BoatClass[];    // at least one
  thresholds: Threshold[];
  daylight?: DaylightWindow;
  flowGaugeRef?: string;       // gauge the flow limit is measured at, e.g. 'nwps:MNTM3', 'usgs:USGS-01170500'
}

interface SavedLocation {
  id: string;
  name: string;
  lat: number;
  lon: number;
  gaugeRef?: string;           // default gauge for display
  ruleSetIds: string[];        // rule sets shown for this location
}

type EvaluationStatus = 'within' | 'outside' | 'unknown';

type UnknownReason =
  | 'missing'      // source supplies the metric but has no value for this hour (null, past forecast horizon)
  | 'stale'        // value older than the metric's maximum age
  | 'qualified'    // value carries a qualifier that makes it unreliable
  | 'noSource';    // no source at this location reports the metric at all

type LightLevel = 'daylight' | 'twilight' | 'dark';  // twilight = civil twilight

interface HourResult {
  time: string;
  status: EvaluationStatus;
  light: LightLevel;           // context only; never affects status
  failures: Failure[];
  passes: { thresholdId: string; metric: Metric; value: number; limit: number; unit: Unit }[]; // limits met, for margins (#163)
  unknowns: { thresholdId: string; metric: Metric; reason: UnknownReason }[];
}

type Failure =
  | { kind: 'limit'; thresholdId: string; metric: Metric; value: number; limit: number; unit: Unit }  // value and limit rounded, in unit
  | { kind: 'daylight' };      // hour lies entirely outside the rule set's daylight window
```

Every type has a matching Zod schema. Schemas are the source of truth; types are inferred from them. They live in `packages/core/src/types/`, and the schema and its type share a name (`RuleSet` is both).

`SourceId` is `'usgs' | 'nwps' | 'nws'`. A gauge ref is `usgs:<id>` or `nwps:<id>`.

The schemas also enforce these rules:

- **Times** are ISO 8601 written with `Z`. Offsets such as `-04:00` are rejected, so adapters convert to UTC.
- **`ForecastPoint.time`** must be the start of an hour.
- **Provenance:** every metric present in `ForecastPoint.values` needs a matching `provenance` entry.
- **Value ranges** apply to readings and forecast values. Flow, wind speed and gusts can't be negative, except flow marked with the `reversedFlow` qualifier (#116), rain chance runs from 0 to 1, and wind direction from 0 to below 360.
- **A threshold's `enteredUnit`** must be one of its metric's units (`metricUnits`). Wind direction has no units, so it can't have a limit until directional rules arrive. Combined temperature is entered only in °F.
- **Threshold values:** limits on flow, wind and rain chance must be greater than zero, and rain chance must be at most 1.
- **Boat class scope:** `boatClassIds` is either omitted (every class) or non-empty.
- **Rule sets:** boat class and threshold ids are unique within a rule set, and every scoped threshold names a boat class the rule set has.

### Evaluation

The reasoning behind these rules is in `DOMAIN.md` under "How the app applies limits."

The code is in `packages/core/src/evaluation/evaluate.ts`.

- `evaluateHour(point, { ruleSet, boatClassId, lat, lon, now, unavailableMetrics? }) → HourResult`
  - Called on a single hour without `unavailableMetrics`, it can't distinguish `noSource` from `missing`, so an absent value is reported as `missing`. `evaluateTimeline` passes the list in.
  - Throws if the rule set has no such boat class, if `now` isn't a valid UTC time, or if the point fails the `ForecastPoint` schema (for example a time that isn't on the hour). Each of these would otherwise make every value look fresh or misplace the hour. `evaluateTimeline` checks the boat class even when the forecast is empty.
- `evaluateTimeline({ forecast, ruleSet, boatClassId, lat, lon, now, flowByGauge? }) → { hours: HourResult[], unavailableMetrics: Metric[], hasLimits: boolean }`
  - `unavailableMetrics` lists metrics with an applicable threshold but no provenance at any hour (`noSource`), so the UI can show one notice per rule set instead of 48 unknowns. For a combined temperature limit, it lists the part with no source (for example `waterTemp`).
  - `flowByGauge` holds flow series by gauge ref. If the rule set names a flow gauge, each hour's flow is replaced with that gauge's flow for the same hour. If the gauge has no data, flow is `noSource`. It never falls back to the location's display gauge. Only flow moves to the named gauge; a gauge height limit is still evaluated at the display gauge, until a club needs otherwise.
  - `hasLimits` is false when the rule set has no thresholds for the boat class and no daylight window. Every hour would then be vacuously `within`, so `hours` is returned empty: no client can show "within Club A's limits" for a club with none. The UI shows its empty state ("enter your or your club's limits") instead.
- `freshness(metric, kind, asOf, now) → 'fresh' | 'stale' | 'future'` applies the maximum ages below and the future tolerance. Evaluation treats `stale` and `future` alike, and the web app uses the same function to flag current readings.
- `findWindows(hours, { ruleSet, lat, lon }) → { start, end }[]` returns ISO 8601 UTC times, with `end` exclusive. It's in `packages/core/src/evaluation/windows.ts`.
  - A window is a contiguous run of `within` hours. An `outside` or `unknown` hour ends a run, and so does a gap in the timeline.
  - With a daylight window, edges are cut at the rule set's daylight window, inward to whole minutes. A window never starts before the daylight window opens or ends after it closes.
  - The start is cut by the first hour's solar day and the end by the last hour's.
  - A window that cutting leaves empty is dropped.
  - During polar day nothing is cut.
- `findPeriods(hours, { ruleSet, lat, lon }) → Period[]` and `nextWindow(periods, now)` are in `packages/core/src/evaluation/periods.ts`. They feed the main screen's summary: the answer.
  - A period is a run of rowing hours with the same status. Night and gaps split periods.
  - Edges are cut to the minute at the rule set's daylight window, or at civil dawn and dusk (`civilDaylightSpan`), so a period never runs into the dark.
  - Each non-within period carries its reasons: the worst value against each limit that failed, with how many hours failed it, and each unknown metric and reason. Doubted values are listed the same way, one entry per metric and `DoubtReason`.
  - `nextWindow` returns the first within period not yet over, the period under way now if the window is later, and the next period that isn't within ("what follows"). A within period tomorrow morning isn't a change.
  - `windowOutlook(periods, hours, now)` picks the window for the answer (the next within one, or the next probable one when there is none) and says how it ends (#167). It follows only periods that touch the window: `probablyUntil` is where directly following probable hours stop, and `afterwards` is `unknown` when unknown or missing hours come next, or `forecastEnd` when the forecast stops during the rowing day. A limit reached, or the end of the rowing day, sets neither.
- `isRowingHour` (rowing hours, below) is in `windows.ts` and shared by `findLimitingFactor` and `findPeriods`.
- `findLimitingFactor(input, timeline) → { metric, reason: 'mostHoursOutside' | 'leastHeadroom', hoursOutside, headroom } | null`
  - It takes the same `input` given to `evaluateTimeline`, plus that call's result. Because of that, it ranks against the same flow series evaluation used, including a rule set's named gauge (`forecastForRuleSet`). It's in `packages/core/src/evaluation/limitingFactor.ts`.
  - Considers only metrics that have a limit applying to the boat class, excluding `unavailableMetrics`, and only rowing hours. Rowing hours are defined as follows:
    - With a daylight window: hours not entirely outside the rule set's window, meaning hours without a `daylight` failure.
    - Without one: hours overlapping civil dawn to civil dusk (`hourOverlapsCivilDaylight`). This includes pre-sunrise twilight, because crews often push off before sunrise with lights.
  - Picks the metric that causes the most hours to be `outside`, even if another metric is further past its limit. An hour counts once per metric, however many of that metric's limits it fails. Ties break by least headroom.
  - A metric with several limits (a min and a max, or limits for different classes that both apply) takes the least headroom among them.
  - A metric with no usable value in any rowing hour has no headroom and isn't considered. That includes unavailable metrics.
  - If no hours are outside, picks the metric with the least headroom (defined below).
  - Returns `null` if no metric qualifies.
  - The main screen names this metric as the one deciding the answer. Tested like the rest of evaluation.
- Evaluation is always per rule set and boat class. The UI may show several rule sets side by side for one location.
- `now` is passed in, never read from the clock, so evaluation stays pure and testable.
- Must be thoroughly unit tested. This is the most important logic in the product.

#### Hour status

For each threshold that applies to the boat class, in this order:

1. If the metric has no provenance at any hour: unknown, `noSource`.
2. If the value is null or absent for this hour: unknown, with the provenance's `withheld` reason (`noForecast`, `forecastDisagrees`) if it has one, otherwise `missing`.
3. If the value's provenance carries a disqualifying qualifier (`iceAffected`, `equipmentMalfunction`, `estimated`, `unreliable`): unknown, `qualified`. `provisional` does not disqualify. Each adapter maps its source's codes; any code an adapter doesn't recognize becomes `unreliable` and is logged.
4. If `now - asOf` exceeds the maximum age: unknown, `stale`. So is a value dated more than 1 hour after `now` (`futureToleranceHours`), which points to a clock or adapter error rather than unusually fresh data.
5. Otherwise compare (see "Comparison") and record a `limit` failure if it fails.

Separately, if the rule set has a daylight window and the hour `[time, time + 1h)` lies entirely outside it, add a `daylight` failure. An hour that partly overlaps the window is evaluated normally; `findWindows` trims it. Without a daylight window, light never affects status.

The window is measured from the sunrise and sunset of the solar day containing the middle of the hour (`daylightWindowSpan`). During polar day the window covers the whole day. During polar night there's no sunrise to measure from, so every hour is outside the window.

Each hour's `light` is the level at the middle of the hour (`time + 30 min`): `daylight` between sunrise and sunset, `twilight` between civil dawn and sunrise or sunset and civil dusk, `dark` otherwise. UI copy describes it ("before sunrise, twilight") and never turns it into an instruction such as "lights required."

A flow value withheld as `forecastDisagrees` that carries the set-aside forecast (`provenance.setAside`) is still compared, as a value the app doubts, if that forecast is within its maximum age (decision 0020). Its threshold is listed in `doubtful`, and a failure on it is marked `doubtful: true`.

A flow forecast marked `provenance.unconfirmed` is doubted too, as `forecastUnconfirmed`, against any flow limit (decision 0037).

A flow forecast that meets a maximum limit but is above 75% of it (`CLOSE_TO_LIMIT` in `evaluate.ts`) is also doubted, as `closeToLimit` (decision 0036). It is the same comparison as the limit's: both sides rounded in the entered unit, and exactly 75% isn't above. It applies to values with `kind: 'forecast'` and to a set-aside forecast, never to an observation, measured or held. `doubtful` has one entry per threshold and reason (`DoubtReason`), so a set-aside or unconfirmed forecast close to the limit has both.

Then: any failure makes the hour `outside`, including one on a doubted value. Otherwise any unknown makes it `unknown`. Otherwise any doubted value makes it `probablyWithin`. Only an hour with every applicable threshold present, usable, trusted and passing is `within`. An outside result does not hide unknowns; both lists are returned so the UI can explain both. The limits met are returned too, in `passes`, with the same rounded value, limit and unit as a failure, so `limitMargin` can give the margin from the comparison that set the status.

For `combinedTempF`, the hour is unknown if either component is unknown. The unknown entry names the component's metric (for example `waterTemp`) and its reason, so the UI can say which reading is the problem. If both are unusable, it names air temperature.

#### Maximum ages

Constants in `packages/core`, starting values to tune in M9:

| Metric and kind | Max age of `asOf` |
|---|---|
| flow, gaugeHeight, observation | 3 h (6 h until M9 backtesting; see `backtesting.md`) |
| waterTemp, observation | 24 h |
| flow, gaugeHeight, NWPS forecast | 36 h |
| weather metrics, NWS forecast | 12 h |
| weather metrics, observation | 12 h (no agreed limit yet; same as the forecast) |
| waterTemp, forecast | 24 h (no source forecasts it today) |

Flow for each hour comes from the NWPS forecast when the gauge has one. Hours after the last forecast step have no flow value (`missing`); the latest observation is not used there. Otherwise the latest flow or gauge height observation stands in, with `kind: 'observation'`, only for hours that start within its maximum age (3 hours) of it. Later hours have no value, with `withheld: 'noForecast'` on the provenance, and evaluation reports them as unknown, `noForecast` (#117). At Montague in 2026, flow moved more than 25% within 3 hours of a reading about a quarter of the time, and within 6 hours 43% of the time.

A flow forecast is set aside when its value for the hour of the latest flow measurement is more than 25% from that measurement (`FORECAST_DISAGREEMENT` in `riverHours.ts`, #82). When the forecast starts after that hour, as a new one does, its first step is used if it is within 3 hours of the measurement (`FIRST_STEP_HOURS`, #169). Only a usable measurement from the current hour or the one before counts. Flow is then unknown, `forecastDisagrees`, for every hour after the current one: the reading isn't held (#144). The set-aside forecast is returned in `flowSetAside` to be shown dashed. 25% is above the 20% that Montague's flow moves within an hour 90% of the time, and below the roughly 50% gap found in #82. Gauge height is not checked, since a percentage of a stage reading has no meaning. Water temperature is always the latest observation. The UI shows which applies from `provenance`.

When the latest flow reading is from the current hour or the one before but is flagged (`disqualifyingQualifiers`) or null, nothing can be compared, and each hour's forecast flow carries `unconfirmed: true` on its provenance (#169). An older reading, or none, marks nothing. The field is optional: a web app from before it existed drops it and shows the hour as it did, and a copy kept from before then still parses.

The current hour is the exception (#75): `withLatestMeasurements` (`apps/api/src/services/latestMeasurements.ts`) replaces each value in `/conditions`' first hour, and in the first hour of each `flowSeries`, with the latest measurement of that metric. The measurement comes from the USGS gauge, or from the NWS station when current weather has `basis: 'station'`, never a forecast-based "current". It applies only if the measurement:
- has a value (a station's missing gust leaves the forecast)
- is newer than the value's `asOf`
- was taken in the current hour or the one before
- is for a metric the hour already has

The replaced value carries `kind: 'observation'` with the reading's qualifiers, so freshness and qualifier checks apply to it.

If a rule set names a flow gauge, its flow limit is evaluated against that gauge's data, which may differ from the location's display gauge.

#### Comparison

Limits are stored at display precision. The `Threshold` schema rejects a value that, converted to its `enteredUnit`, has more decimals than that unit shows, so 15.5 mph is rejected. Rounding such a limit would loosen a maximum: 15.5 would become 16 and let 15.8 through.

Comparisons happen in the threshold's `enteredUnit`, at display precision, so the result agrees with the numbers on screen:

1. Convert the reading and the threshold value from SI to `enteredUnit`.
2. Round both to that unit's precision with the same rounding function the UI uses for display.
3. Compare. Max, inclusive: within if `value <= limit`. Max, exclusive: `value < limit`. Min, inclusive: `value >= limit`. Min, exclusive: `value > limit`.

Precision per unit (`unitDecimals` in `packages/core/src/units/units.ts`, used by both evaluation and display):

| Unit | Decimals |
|---|---|
| cfs | 0 |
| kcfs | 1 |
| m³/s | 1 |
| ft, m | 2 |
| °F | 0 |
| °C | 1 |
| mph, km/h | 0 |
| m/s | 1 |
| percent | 0 |

Rounding is half away from zero (`roundHalfAwayFromZero`). Values are first trimmed to 12 significant digits, so floating-point noise can't push a value across a rounding boundary: 2.675 is stored as 2.67499999… but still rounds to 2.68. `combinedTempF` is the sum of air and water temperature each converted to °F and rounded to a whole degree, so its `enteredUnit` is always `degF`.

#### Headroom

Headroom is a unitless margin used only to rank metrics in `findLimitingFactor`. It is computed in SI from the worst value over rowing hours (the highest for a max, the lowest for a min), ignoring unknown hours:

- `margin = limit - worst` for a max, `worst - limit` for a min.
- `headroom = margin / scale`, where `scale` depends on whether the metric has a true zero:
  - flow, windSpeed, windGust, precipChance: `scale = limit`. The rule set editor rejects limits of zero or less for these.
  - waterTemp, airTemp: `scale = 10 °C`.
  - combinedTempF: `scale = 18 °F`.
  - gaugeHeight: `scale = 1 m`. Gauge height is measured from an arbitrary local datum, so a ratio to the limit is meaningless.

Dividing temperatures by their limit would divide by zero at 0 °C and flip sign below it, so temperatures and gauge height use fixed scales. The fixed scales are starting values to tune in M9.

### Units

- Explicit conversion functions per unit pair, no general-purpose library needed. They live in `packages/core/src/units/units.ts`.
- **Conversion functions:**
  - `fromSI` and `toSI` convert between SI and a unit.
  - `fromInternal`, `toInternal` and `displayValue` take the metric as well. Use them for any metric's value: `combinedTempF` is stored in °F, not SI, so these leave it unchanged, and they throw if asked for it in any unit other than °F.
  - `displayValue` returns a value as it appears on screen. Evaluation compares against the same number.
- Display preferences: `'us'` (cfs, ft, °F, mph) and `'metric'` (m³/s, m, °C, km/h). Combined temperature stays in °F in both, and rain chance is always a percent. The mapping is `displayUnits`. Store the preference, convert at render.

### Daylight

- Use the `suncalc` library for sunrise, sunset, civil dawn, and civil dusk (suncalc's `dawn` and `dusk`). No external API. The code is in `packages/core/src/daylight/daylight.ts`.
- **suncalc 2.x behavior:**
  - It works in degrees.
  - It returns `null` for an event that doesn't happen that day, and sets `alwaysUp` or `alwaysDown` when the Sun never crosses the horizon.
  - `getPosition` returns altitude corrected for atmospheric refraction, so classify light levels from `getTimes` event times rather than from altitude.
- **`daylightTimes(date, lat, lon)`** returns civil dawn, sunrise, sunset and civil dusk for a local date, in UTC, plus `sun`: `risesAndSets`, `alwaysUp` or `alwaysDown`.
  - suncalc returns the events of the solar day that contains the instant it's given. Asking at the date's approximate local solar noon therefore selects the right local day with no time zone needed.
  - A summer sunset in the US often falls on the next UTC date. It's still reported with the local day it belongs to.
- **`hourLightLevel(hourStart, lat, lon)`** returns the light level at the middle of the hour.
  - Where the Sun never crosses −6° that day, it falls back to the Sun's altitude: twilight all night in Fairbanks in June, dark in deep polar night.
- Light is context by default. See "Hour status" for how light levels are assigned and when a daylight window affects status.

## apps/api

### Framework

Hono on Node. Export the app type so clients use `hono/client` for typed calls. Routes validate input with Zod (`@hono/zod-validator`).

### Endpoints (MVP)

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness check |
| GET | `/gauges/nearby?lat&lon&radiusKm` | `{ gauges: NearbyGauge[] }`, nearest first, each with the metrics it reports. `radiusKm` defaults to 25, max 100. Whether a flow forecast exists is added with the NWPS adapter (#18). |
| GET | `/gauges/:ref` | `{ gauge, latest: Reading[], sources }` for a `usgs:` ref. Returns 404 if there's no such gauge. If the readings fail, it still returns the gauge, with that source marked `error`. `nwps:` refs get 501 until #18. |
| GET | `/conditions?lat&lon&gaugeRef?&flowGaugeRefs?` | Current readings plus 48-hour hourly forecast (including forecast flow where available) and daylight data. `flowGaugeRefs` (comma-separated, up to 5) adds flow series for gauges named by rule sets. Always 200 on valid input; failures are reported per source. |
| POST | `/forecasts/:ref` | Archives an `nwps:` gauge's current forecast and answers 204. Called by the web app when a response's `Unsaved-Forecast` header names the gauge (see `forecast_archive` below). It goes through the cache, so repeats don't add NWPS requests. |
| GET | `/river?lat&lon` | `{ river: RiverShape \| null }`: the river or lake at a location, with a line along it, for the river map. Null where none is mapped well enough. 502 when USGS can't be reached. The browser may keep an answer for a week. |
| GET | `/places/search?q` | `{ places: Place[] }` from Nominatim, US only, at most 5. `q` is 2 to 200 characters. Clients call it only when the user submits a search (the usage policy forbids autocomplete). Returns 503 when `GEOCODING_ENABLED=false`. |

Routes validate input with `@hono/zod-validator` and answer 400 on invalid input. An adapter failure becomes 502 with `{ error: { source, kind, message } }`. `createApp(deps)` takes the adapters, so route tests pass in fake ones.

`/conditions` returns raw normalized data. It does not evaluate rule sets, because rule sets live on the device in the MVP. Clients call `packages/core` evaluation locally. When accounts and notifications arrive, the server runs the same core functions.

### Response shape for `/conditions`

```ts
// Zod schema: ConditionsResponse in packages/core/src/types/conditions.ts, so clients can re-validate a kept copy
{
  location: { lat, lon, timezone: string | null, place? },   // timezone from NWS; null if NWS failed
  gauge?: { ref, name, lat, lon },
  current: Reading[],                 // station or forecast weather, plus the gauge's latest readings
  trends: Trend[],                    // flow and gauge height at the display gauge, for each it reports now (#73)
  flowSetAside: FlowSetAside[],       // a flow forecast set aside for disagreeing (#82), with its evidence, to show dashed and never compare (#144)
  currentBasis?: 'station' | 'forecast',
  station?: { id, name, distanceKm },
  forecast: ForecastPoint[],          // 48 hourly points
  flowSeries: { gaugeRef, name?, points: ForecastPoint[] }[],  // flow values with full provenance (asOf, kind, qualifiers), so stale and qualifier checks work for rule-set gauges
  daylight: { date, civilDawn, sunrise, sunset, civilDusk }[],
  alerts: { id, event, headline, severity, onset, ends }[],   // ends is null when NWS gives no end
  alertsStatus: { status: 'ok' | 'stale' | 'error', fetchedAt? },   // the alerts request alone (#161)
  sources: { id, status: 'ok' | 'stale' | 'error', fetchedAt?, message? }[]
}
```

Partial success is normal. If NWS fails but USGS succeeds, return what is available with per-source status. Never fail the whole response because one source failed.

How `getConditions` builds it (`apps/api/src/services/conditions.ts`):

- **Through the cache:** every source call goes through the source cache. The NWS forecast is cached 72 hours deep and cut to the 48 hours from the current hour, so a cached forecast doesn't drift behind.
- **River values for each hour** come from `riverHours`:
  - flow and gauge height from the NWPS forecast where it covers the hour, and missing after it ends
  - otherwise the latest observation for hours starting within 3 hours of it, then withheld (`noForecast`)
  - a flow forecast more than 25% from the latest measurement, for its hour or at the first step of a new forecast, is set aside, and flow is withheld (`forecastDisagrees`) without holding the reading
  - forecast flow is marked `unconfirmed` when the latest reading is recent but flagged or null (#169)
  - water temperature always from the latest observation
- **USGS gauges** are linked to NWPS by site number. The stage-and-flow forecast is fetched only when the gauge has one.
- **`trends`** (#73): for each of flow and gauge height the display gauge reports now, `trendOf` (`packages/core/src/series/trend.ts`) measures from the earliest usable reading in the 3 hours before the latest to the latest. Below 2 hours apart it's `unknown` (`shortHistory`). A USGS gauge's history is its last 4 hours from `getHistory`, one cached call per metric (`usgs:history:<id>:<metric>`); a failure leaves that trend `unknown` (`historyError`) without marking USGS as failed. An NWPS gauge's observations reach back days, so they serve as its history. Rule-set flow gauges get no trend. The web app also shows a trend as unknown when the latest reading is stale. `trends` defaults to `[]`, so a copy kept from before it existed still parses.
- **`daylight`** covers each local solar date in the window, so it doesn't need a time zone.
- **`sources`** has one entry per source used: `error` if any call failed with nothing cached, otherwise `stale` if any was served stale, otherwise `ok`. `fetchedAt` is that source's oldest data in the response. Lookups (the NWS point, cached 30 days, and gauge metadata, cached 7) count toward the status but not toward `fetchedAt`, so a source that supplied only lookups, such as NWPS for a gauge with no forecast, has none (#164).
- **`alertsStatus`** is the alerts request's own result, so received alerts are shown when another NWS call fails, and a failed request isn't read as no alerts (#161). `stale` means `alerts` is the last list received, from `fetchedAt`. It defaults to `error`, so a copy kept on a device from before it existed still parses.
- **When every source fails** with nothing cached, the response is still 200 and still valid: empty readings, 48 empty forecast hours, and every source `error`.

### Adapters

Every adapter method returns a `SourceResult<T>` and never throws:

```ts
type SourceResult<T> = { ok: true; data: T } | { ok: false; error: SourceError };
interface SourceError { source: SourceId; kind: 'timeout' | 'network' | 'http' | 'parse'; message: string; status?: number }

// apps/api/src/adapters/types.ts. Implemented by apps/api/src/adapters/usgs/usgs.ts.
interface FlowSource {
  id: SourceId;
  findNearby(lat: number, lon: number, radiusKm: number): Promise<SourceResult<NearbyGauge[]>>;  // nearest first
  getGauge(gaugeId: string): Promise<SourceResult<Gauge | null>>;   // null when the gauge doesn't exist
  getLatest(gaugeId: string): Promise<SourceResult<Reading[]>>;
  getHistory(gaugeId: string, metric: Metric, from: string, to: string): Promise<SourceResult<Reading[]>>;  // one metric per request
}

// Implemented by apps/api/src/adapters/nwps/nwps.ts.
interface FlowForecastSource {
  id: SourceId;                // 'nwps'
  findNearby(lat: number, lon: number, radiusKm: number): Promise<SourceResult<NearbyGauge[]>>;  // each with hasFlowForecast
  getGauge(identifier: string): Promise<SourceResult<Gauge | null>>;  // NWS location ID, or a bare USGS site number to find its forecast point
  getStageFlow(lid: string): Promise<SourceResult<{ observed: Reading[]; forecast: ForecastPoint[]; issuedAt: string | null }>>;
}

// Implemented by apps/api/src/adapters/nws/nws.ts.
interface WeatherSource {
  id: SourceId;
  getPoint(lat: number, lon: number): Promise<SourceResult<{ gridId, gridX, gridY, timeZone, place? }>>;
  getHourlyForecast(lat: number, lon: number, hours: number): Promise<SourceResult<ForecastPoint[]>>;  // from the current hour
  getCurrent(lat: number, lon: number): Promise<SourceResult<{ basis: 'station' | 'forecast'; station?: { id, name, distanceKm }; readings: Reading[] }>>;
  getAlerts(lat: number, lon: number): Promise<SourceResult<Alert[]>>;
}
```

Adapter rules:

- Parse every response with a Zod schema. On parse failure, log the raw payload shape and return an error status, never throw raw errors upward. `fetchJson` in `apps/api/src/adapters/http.ts` does this for every adapter: it handles timeouts, network and HTTP errors, and schema mismatches. It logs only the payload's shape (keys and types), never its values.
- Adapters take `fetch`, `logger` and `now` as options. Tests inject a `routedFetch` (`apps/api/test/fixtures.ts`) that serves recorded fixtures and fails on any request it doesn't expect, so no test can reach the network.
- `Gauge` and `NearbyGauge` (a gauge plus `distanceKm`) are Zod schemas in `packages/core/src/types/gauge.ts`. `distanceKm` and `boundingBox` are in `packages/core/src/geo/geo.ts`.
- A negative discharge gets the `reversedFlow` qualifier (USGS and NWPS observations), which is disqualifying, so evaluation reports it as unknown (`reversed`) and never compares it (#116).
- A reading the core `Reading` schema rejects otherwise is kept with a null value and logged. That makes it `missing`, never dropped silently.
- **NWS:**
  - **Requests:** the adapter sends `NWS_USER_AGENT` on every request and retries a 5xx once after a pause. It never retries a 4xx.
  - **Forecast:** grid intervals (`PT3H`, `P1D`, …) are expanded to hours. An hour that no interval covers is `null`, which means missing, not absent. Units are converted from their WMO codes, and a series in an unknown unit is skipped and logged.
  - **Current weather** follows #19: the nearest station within 30 km whose observation is no more than 2 hours old. Otherwise it's the forecast's current hour, with `basis: 'forecast'`: `observedAt` is the hour and `forecastUpdatedAt` is the grid's update time.
  - **Quality control:** station values that NWS quality control marked rejected (`X`) or questioned (`Q`) are `unreliable`.
  - **Alerts:** times are normalized to UTC. A missing `ends` stays null (`expires` is when the message lapses, so it isn't used), and an unknown severity becomes `Unknown`.
  - **`Alert`** is a schema in `packages/core/src/types/alert.ts`.
- **Nominatim** (place search, not a data source): every request first reserves a start time from a gate shared through Postgres (`createDatabaseGate` in `apps/api/src/services/requestGate.ts`, table `request_gates`), so each starts at least 1.1 s after the previous one across every API instance, and the app stays under the policy's one request per second. If the gate can't be checked, the request isn't sent and search returns an error with kind `unavailable`. Results are cached for 30 days by normalized query (trimmed, single-spaced, lowercase). A result with coordinates out of range is dropped and logged.
- **NWPS forecast:** `getStageFlow` turns the 6-hourly forecast into hourly `ForecastPoint`s with `interpolateHourly` (`packages/core/src/series/interpolate.ts`). It's linear between steps and never extrapolates. An hour next to a missing step is null. Hours between steps carry `interpolated: true`, and every hour's provenance `asOf` is the forecast issue time. A gauge without a forecast returns `forecast: []` and `issuedAt: null`.
- Convert to SI inside the adapter. Nothing outside an adapter knows a source's native units.
- Set timeouts on every request (default 10 s).
- Send required headers (NWS requires a `User-Agent` with contact info).
- Details for each source live in `DATA_SOURCES.md`.

### Caching

Fetch on demand, cache in Postgres. One scheduled job a day saves flow forecasts for later comparison (decision 0033); nothing the app shows depends on it.

- Cache key: source plus request identity (for example `usgs:latest:USGS-01170500`, `nws:forecast:BOX/64,56`).
- **TTL per source type** (starting points, tune later; `cacheTtlMs`):
  - USGS latest and history: 10 min
  - NWPS stage/flow: 30 min
  - NWS hourly forecast: 30 min
  - NWS current observations: 10 min
  - NWS alerts: 5 min
  - NWS points lookup: 30 days
  - Gauge metadata: 7 days
  - Nominatim place search: 30 days (places don't move, and the usage policy asks for caching)
  - River shapes: 180 days, including that a location has none
- **On upstream failure**, serve the last cached value marked `stale` if one exists.
- **Concurrent fetches** for the same key are deduplicated in process.
- **Implementation:** `createSourceCache({ db, logger, writes, now })` in `apps/api/src/services/sourceCache.ts`. `cache.get(key, ttlMs, schema, fetch)` returns one of three results:
  - `{ status: 'ok', data, fetchedAt, cached }`: a fresh stored result, or a new fetch.
  - `{ status: 'stale', data, fetchedAt, error }`: the source failed after expiry, so the last result is served.
  - `{ status: 'error', error }`: the source failed and nothing is cached.
- **Expiry:** a stored result is fresh until strictly before `expires_at`, and a failed refetch keeps the old row.
- **Stored payloads** are re-parsed with the schema on read. A payload from an older shape is treated as a miss and logged.
- **The cache is an optimization:** a database read or write failure is logged and the request goes to the source directly.
- **When the database is slow** (#166), a request doesn't wait for it:
  - **Reads** get 0.5 s (`CACHE_PATIENCE_MS`). Then the source is asked too, while the read carries on up to the 5 s limit. A fresh stored result that arrives before the source answers is used, with its real age. If the source fails, the request waits for the read, so the last stored copy is served as `stale` rather than an error.
  - **The wait happens once,** not once per read: while any read is overdue, later ones ask the source at once. One `cache: read slow` warning is logged per slow spell.
  - **One fetch per key** still holds. A fetch outlasting the call that started it is joined by the next call, and a result not yet written is served from memory.
  - **Writes** don't block the request; see Time limits below. A write that was held up never replaces a newer row.
  - **Place search** waits for the cache before asking Nominatim (`waitForCache`). Its request gate needs the database anyway, so asking early would save no time and could send a query that's already stored.

### Database (Drizzle, Postgres)

MVP tables:

- `source_cache`: `key` (pk), `payload` (jsonb, normalized data), `fetched_at`, `expires_at`.
- `request_gates`: `name` (pk, e.g. `nominatim`), `last_start` (the latest reserved start time). One row per rate-limited service.
- `error_events`: `id`, `occurred_at`, `level` (`warn` or `error`), `message`, `details` (jsonb), `route`. Kept 30 days. See Error logging.
- `forecast_archive`: `source` (`nwps`), `ref` (the NWPS gauge), `issued_at`, `recorded_at`, `points` (jsonb, the hourly forecast as the adapter returned it). One row per gauge and issue time. Written when the app fetches a new NWPS forecast, kept 400 days and pruned on write, at most once an hour (`createForecastArchive`, #81). If a slow database hasn't saved it when the response goes out, the response names the gauge in an `Unsaved-Forecast` header and the web app asks `POST /forecasts/:ref` in the background to finish the save (`saveForecast` in `services/stageFlow.ts`, #166). NWPS serves only its current forecast, so this is the only way to compare a forecast with what was measured later. Besides the forecasts fetched while someone views a location, a daily job fetches those of the gauges in use (`services/dailyForecasts.ts`, decision 0033).
- `gauges`: `ref` (pk, e.g. `usgs:USGS-01170500`, `nwps:MNTM3`), `source`, `name`, `lat`, `lon`, `metrics` (text[]), `has_flow_forecast` (bool), `linked_ref` (the matching gauge in the other source, when known), `updated_at`. Populated lazily from nearby searches.

Migrations via `drizzle-kit`, committed to the repo:

- **Schema:** `apps/api/src/db/schema.ts`. Migrations go in `apps/api/drizzle/`, and Biome skips that generated folder.
- **Driver:** postgres.js (`postgres`).
- **Time limits:** every database call the API makes (cache read and write, error log writes, the Nominatim gate) is cut off after 5 s (`withTimeout` and `DATABASE_TIMEOUT_MS` in `apps/api/src/db/client.ts`) and then counts as failed. postgres.js limits connecting (`connect_timeout`) but not a query on an open connection, so without this a database that stops answering held `/conditions` open with no error (#122). Requests wait much less than that: 0.5 s for cache reads (see Caching), and 0.5 s before the response for writes still pending (`createPendingWrites` in `apps/api/src/db/pendingWrites.ts`), so a slow database adds about 1 s to `/conditions`. The one exception is a source that fails while the database is slow, which waits for the stored copy.
- **Work after the response:** Vercel promises to finish only work passed to `waitUntil` from `@vercel/functions`, which isn't a dependency. A write still pending when the response goes out may be lost. That's harmless for a cache row, which is fetched again, but a forecast can't be fetched later, hence `POST /forecasts/:ref`.
- **Why the database is slow** (#166): Neon archives a branch that is older than 14 days and hasn't been used for 24 hours, and that can't be turned off on the free plan. The next connection waits while it's restored, for 3 to 7 s in Neon's operations history (`timeline_unarchive`), against 0.3 to 1.8 s to wake a branch that's only suspended.
- **Check constraints:** `gauges.source` is `usgs` or `nwps`, `ref` starts with its source, latitude and longitude are in range, and `source_cache.expires_at >= fetched_at`.
- **`has_flow_forecast`** is nullable: null means NWPS hasn't been checked yet.
- **Local database:** `docker-compose.yml` runs `postgres:18` (decision 0013). `drizzle.config.ts` falls back to that container's URL when `DATABASE_URL` is unset.
- **Migrating:** `pnpm db:migrate` applies migrations. Re-running it is a no-op.

### Error logging

Decision 0018. Vercel keeps runtime logs for one hour, so warnings and errors are also recorded in `error_events`.

- **Warnings:** `createErrorLog` (`apps/api/src/services/errorLog.ts`) provides the `logger` every adapter and the cache use. Each `logger.warn` goes to the console and becomes a row.
- **Unhandled exceptions:** the app's `onError` records the error's name, message, and stack with the route pattern (for example `/gauges/:ref`), never the request path or query, which can hold a location. It answers 500 with a generic message. A Hono `HTTPException` passes through unrecorded.
- **Before each response,** a middleware waits up to 0.5 s for pending writes, so a function instance isn't frozen with writes outstanding.
- **A failed write** goes to the console only and never fails the request. Errors while the database is down therefore reach only Vercel's one-hour logs.
- **Retention:** rows older than 30 days are deleted as part of recording, at most once an hour per instance.
- **What's recorded:** fixed messages and the structured details the code passes. Never request bodies, headers, query strings, or IP addresses, and nothing that can place the user: coordinates or place search text. An exception's own message is recorded as thrown, so code shouldn't put request values in error messages.
  - Cache warnings record the key's kind (`nws:point`), not the key, whose rest can be coordinates or search text (`keyKind`).
  - Upstream URLs are recorded with query values dropped and coordinate pairs in the path replaced (`describeUrl`).
  - Database errors are recorded by the driver's message (`describeError`), because a failed Drizzle query's message includes its parameters.
  - Gauge and weather station IDs are recorded. They name public sites, not the user's location, and are needed to debug a source.
- **Reading:** SQL in Neon's console, for example `select occurred_at, level, message, route, details from error_events order by id desc limit 50;`.

### Configuration

Environment variables, validated with Zod at startup (fail fast if missing). It's `loadConfig` in `apps/api/src/config.ts`, and it lists every problem by variable name without echoing values:

- `DATABASE_URL`: a `postgres://` or `postgresql://` URL
- `NWS_USER_AGENT`: app name plus contact email. Required, because NWS answers 403 without it.
- `USGS_API_KEY`: optional. An empty value counts as no key.
- `GEOCODING_ENABLED`: optional, `true` by default. `false` turns place search off without a code change, as Nominatim's policy requires. Nominatim requests send `NWS_USER_AGENT` to identify the app.
- `PORT`: defaults to 3000

`.env.example` at the repo root lists them. `pnpm dev` and `start` load `.env` from the repo root if it exists (`node --env-file-if-exists`).

No secrets in code or fixtures.

## apps/web

- React with Vite, TypeScript strict mode.
- Server state via TanStack Query, using the typed Hono client (`src/lib/api.ts`). Response types come from the API's `AppType`, so a route change that breaks the web app is a type error. Every call throws on a non-2xx response, so a failed request is an error state, never empty data. In development Vite proxies `/api` to the API on :3000; `VITE_API_URL` overrides the base URL.
- Saved locations, rule sets, and unit preference in `localStorage`, behind one storage module (`src/lib/storage.ts`). Rule sets are stored independently of locations so one club's rules can be attached to several locations.
  - Each kind of data has its own key (`rowing-conditions:locations`, `:rule-sets`, `:preferences`, and `:last-conditions` for offline use), so corrupt data under one key never costs the others.
  - Each value is `{ version, data }`. On read, older versions are migrated one step at a time (`migrations[n]` turns version n into n + 1) and the data is validated with Zod.
  - Data that can't be read (bad JSON, no envelope, no migration path, failed validation) is discarded and logged. In a list, only the invalid items are dropped. Data from a newer version is left in place and defaults are used. Reading never throws.
  - Writes are validated first. A failed write (quota, blocked storage) throws to the caller, which must show it.
- **Current conditions** (`src/features/conditions/`): `conditionRows` turns a `/conditions` response into one row per metric. Water temperature comes first, then flow, gauge height, air temperature, wind, gusts and direction. Water temperature at a gauge that doesn't measure it is left out unless one of the location's rule sets has a water or combined temperature limit, matching the chart (#124).
  - **Values:** each row is a name and a value in the chosen units (`displayValue`, `displayUnits`).
  - **Behind one tap** ("Where and when these were measured", a native `<details>`, decision 0040): `measuredGroups` gives each source (USGS gauge, NWS station and distance, or "NWS forecast") and observation time once for the readings that share them, with every qualifier. Times are in the location's time zone. A forecast value gives the hour it's for and when the forecast was updated instead ("For 10:00 PM, updated 4:20 PM (6 h ago)"), and is never called observed.
  - **Trends** of flow and gauge height are always visible, below the value (`trend` on the row).
  - **Visible without a tap** (`notes` on the row): a forecast standing in for a measurement, a stale or future-dated reading, and a flag from the source that keeps the value out of limits. Freshness uses core `freshness`, the same rule evaluation uses. A forecast value is judged by the forecast's update time, not the hour it's for (#164). In a copy kept from before update times were sent, it reads "update time unknown", and is flagged only if the hour itself is past the maximum age.
  - **Gaps say why:** the source reported no value, the gauge doesn't measure it, the location is weather-only, or the source failed. `gaugeUnreached` (`src/lib/gaugeStatus.ts`) tells a gauge that couldn't be reached from a location saved without one, for the summary, the rows and the chart.
  - **Calm wind:** NWS reports calm as 0 m/s from 0°, which is shown as "Calm, no direction".
  - **The panel also shows** today's daylight times by the location's local date, active alerts, and a notice for each failed or stale source.
  - **Alerts** show severity in words, the start when it's in the future, and the end or "No end time given." A line gives when they were last checked, or says the check failed and how old the list is. "No active weather alerts" appears only when NWS answered with none.
  - **Units:** the US/Metric toggle saves to preferences and marks the current choice with `aria-pressed` and a check mark.
- A root error boundary shows a message and a reload button instead of a blank page. Each map has its own boundary, so a map that can't load leaves the rest of the page working.
- **Design tokens and shared components** (`src/styles/`, #77; the present look is decision 0039). New styles follow this convention:
  - **Files, in import order:**
    - `tokens.css` defines every color, type size, spacing step and control height, for light and dark (`prefers-color-scheme`). Colors appear nowhere else, except the page background and headline block repeated in `index.html` and the web app manifest (`vite.config.ts`), which can't read CSS.
    - `base.css` sets the fonts and typography.
    - `components.css` holds the shared controls: button, `.primary`, `.link-button`, `.segmented`, `.field`, inputs, `.notice`, `.tag` and `.visually-hidden`.
    - `features.css` holds feature layout.
  - **Features use tokens by role** (`var(--flow)`, `var(--space-4)`), never raw values, and compose the shared components instead of restyling controls.
  - **Color roles:**
    - Page: `paper`, `surface`, `ink`, `ink-2` (secondary text), `hair` (rules) and `accent` (links and focus). Dark mode's page is slate blue, not near-black.
    - Headline: `block`, `block-ink` and `block-ink-2`. The block's color never depends on the status.
    - Readings: each has a band, a night shade and a line (`flow`, `flow-night`, `flow-line`), and flow and gauge height an area under the line. The families are flow blue, gauge height slate blue, wind purple, air temperature clay, water temperature green, combined temperature stone and rain teal.
    - `over`: past a limit, for the line, the hatching and the words. `problem`: errors, warnings and destructive actions, always in words.
    - `day-*`: the day bars, by status, with their edges and words. Statuses also differ by fill, edge and words, never by color alone.
  - **Contrast:** text is at least 4.5 and lines at least 3 against both the day and night shade of every band, in both themes. The edge of each day bar is at least 3 against the page.
  - `map-*`, `boat`: the river map's land, water and edge, the wind's arrow at the boat with its outline, and the boat.
  - **Shape:** square corners and solid color. No cards, pills, gradients or rows of tiles. Bands and the headline's block run into the page's side margin (`--gutter`), so on a phone they reach both edges of the screen, and on a wide one both edges of the page's column.
  - **Type:** Source Sans 3 for text, with tabular numbers, and Barlow Condensed SemiBold for headings and big numbers (`--font-display`; no other weight is included). Both are self-hosted from `src/assets/fonts/`, latin subset, each with its SIL Open Font License file.
- Charts with visx (scales and shapes). The 48-hour timeline is a feature folder of its own (`features/timeline/`) with its chart components kept independent of data fetching, so they can be tested with fixture data.
- **Main screen order** for a location, all from one evaluation (`evaluateLocation`):
  - **The summary** (`src/features/summary/`). `summaryModel` writes:
    - **The answer as the page's `<h1>`:** the next window ("Within limits today, 2 PM to 6:20 PM"), "now, until …", or "No hours within limits from dawn to dusk in the next 48 hours". The selected rule set is named in the line above, so the headline doesn't repeat it; the sentences for other attached rule sets name theirs.
    - **How the window ends** (`windowOutlook`, #167). An end where a limit is reached, or at dusk, is stated plainly. Any other end says what it is:
      - Probable hours next: "Within limits now, probably until 2 PM", or "Within limits today, 10 AM to 12 PM, probably until 2 PM".
      - Unknown hours next: "Within limits now, unknown after 10 AM", or "Within limits today, 10 AM to 12 PM, then unknown".
      - Both: "Within limits now, probably until 2 PM, then unknown".
      - The forecast stops: "Within limits now, until 8 AM, when the forecast ends".
    - **When any part of that is only probable:** one line saying why ("The flow forecast doesn't match the gauge.", decision 0020; "The gauge can't confirm the flow forecast.", decision 0037; "The flow forecast is close to the limit.", decision 0036), with a sentence for each that applies. Another rule set's sentence carries each reason the line doesn't already give. The words for each `DoubtReason` are in `features/timeline/doubtCopy.ts`; a new reason needs an entry there.
    - **The caveat** that forecasts can be wrong, with every answer.

    `headlineParts` splits the headline into sizes, so the time, or "No hours within limits", is in the largest type. The words stay the same.

    `alertsLine` writes **the alerts line** under the `<h1>` and any reason for doubt, with or without limits (#171, decision 0038). It never affects the answer:
    - Names come from `activeAlertNames` in core: alerts whose `ends` hasn't passed, most severe first (unknown severity last), each name once. One that starts later is included.
    - It is left out only when a check less than an hour old found none. Otherwise: "NWS alerts, as of 3 h ago: …" for a stale list or a check over an hour old, "Couldn't check for new NWS alerts (last checked 3 h ago)" for a stale list with none to name, "NWS alerts last checked 5 h ago" for an old check with none to name, and "NWS alerts couldn't be loaded" for a failed request.
    - The whole line is a plain link to the "Weather alerts" heading (`#weather-alerts`), which has `tabIndex={-1}` so the browser moves focus there as well as scrolling.
  - **The meteogram.**
  - **Current conditions.**

  Copy says "within/outside Club A's limits", never a verdict.
- **Day bars** (`src/features/timeline/`, decision 0040):
  - `dayBarsModel` turns the evaluation's periods into one row per local day: its result in words, its bars, and the clock all rows share (`clockRange`: the earliest first light rounded down to the hour, to the latest last light rounded up). Positions are the wall clock's, not hours since the forecast began, so a daylight saving change doesn't shift a day. Periods are cut at local midnight.
  - `DayBars` draws the rows and the selected hour's line in words, with 48 px arrows. A bar's label is the longest wording that fits (`barLabel`), worked out for a 375 px phone and again for a wide one.
  - **The selected hour** is held by `TimelineSection`, by its time, and passed to the day bars, the chart and the map. It starts at the next window's first whole hour, and follows it as time passes or data changes until the person picks an hour. A picked hour is kept by its time, not its position, so new data doesn't move it; once it is no longer in the forecast, it returns to the next window (`readoutHour`, #177).
  - **The river map** (`RiverMap.tsx`, words and places in `riverMapModel.ts`; decision 0041):
    - `services/riverShape.ts` in the API picks the river and its line from 3DHP: it joins a river's lines downstream, keeps the stretches that are on water, and takes the closest river counted in its own widths, so a boathouse at the mouth of a creek gets the river.
    - `packages/core/src/river` has the math: a flat plane in meters with longitude scaled, the boat's heading along the line, and the wind's angle off the bow.
    - `CurrentConditions` asks for `/river` beside `/conditions`. While it loads, a box the size of the map holds the place. Null or a failure shows `WindMap`.
    - The boat is dragged from a 48 px handle with `touch-action: none`. Everywhere else on the map a finger scrolls the page. A native range input, laid invisibly over the map, moves the boat by keyboard and VoiceOver, and arrow keys move it the way they point.
  - **Tapping and dragging** (`useHourGesture`) is the same for the bars and the chart: a tap, or a sideways drag, picks the hour, and a vertical one is left to the page (`touch-action: pan-y`). For keyboard and VoiceOver there is one native range input, laid invisibly over the hour's words, with `aria-valuetext` giving the hour, its status and its light.
- **Meteogram** (`src/features/timeline/`):
  - `meteogramModel` turns a `/conditions` response and its evaluation into rows on one time axis:
    - flow (a hydrograph) from the selected rule set's own gauge when it names one, the same series it is evaluated against (`LocationEvaluation.forecast`), with that gauge's name and latest measurement; otherwise from the location's gauge. A weather-only location shows flow when the rule set names a gauge. The summary's context line follows the same gauge.
    - wind (a band from sustained to gusts, with arrows every 3 hours), air temperature, water temperature (left out at a gauge without it, unless a water or combined temperature limit needs a row saying it isn't measured), gauge height and combined temperature when a limit uses them, and rain chance (bars, 0–100%)
    - each applicable limit, in the row's display unit
    - a scale per row rounded to steps of 1, 2 or 5, so its top and bottom labels read as 25,000, not 22,177
    - the latest measurement at the current time; one further outside the forecast than half its span or a quarter of its size is marked off-scale and drawn at the edge, so a forecast that missed doesn't flatten the row. Weather counts as measured only when `currentBasis` is `station`; otherwise the current weather is the forecast's and has no dot (#163)
    - a readout per hour (`Readout`): the value ("3,090 cfs") and notes, first the margin to the limit ("10 under"), from `limitMargin` in core, so it can't contradict the hour's status (#163). It is for the limit failed by the most, or the closest one when none fails, counting only limits for the chosen boat class. When the row has several limits, it names the one it's for ("4 over wind limit", or "200 below limit 1,000" when two are on the same metric). The gap is in the unit the limit was entered in, named when that isn't the row's ("0.3 kcfs over"). A value exactly at the limit reads "at limit", or "at limit, outside" when the limit excludes it. A value evaluation didn't compare (stale or flagged) has no margin. When the current hour holds a measurement and the next a forecast, that point is marked `measured`: its readout has a note saying so and the lines start at the forecast, so the measured dot isn't joined to a forecast that may disagree with it (#82). A flow forecast doubted for being near its limit adds "close to limit", naming the limit when the margin is for another; only a set-aside forecast reads "doesn't match gauge" (#168).
    - windows (which set the hour first shown), twilight and night from the exact daylight times, and day and hour labels in the location's time zone
    - each hour's light in words ("Daylight", "Twilight, then night"), so light isn't shown by shading alone
  - `Meteogram` draws from the model with visx `scaleLinear`, `LinePath` and `Area`, positioning by percentage so it fits any width without measuring.
    - **Rows:** each is a band of its reading's color with its nights shaded. The name, value and notes for the selected hour are above the plot (`RowHead`), so they cover no line. The longest notes of any hour hold their space, so the page doesn't move as the hour changes. A note on a failed limit is in the over-limit color, and one that gives a reason for doubt is bold.
    - **Past a limit:** `pastLimit` in `chartGeometry.ts` finds each stretch, from the point where the line crosses the limit. It is hatched and its line is in the over-limit color. The hatching is a box cut to shape with `clip-path`, since a pattern inside the stretched SVG would stretch too.
    - **Limit labels:** `placeLimitLabels` puts each beside its line where it covers the least (lines, other labels, scale numbers, hatching), worked out for a 375 px phone. A wider plot gives a label a smaller share of the width, so a clear place stays clear.
    - **Missing hours** break the line, a gap of 9 hours or more says "no value", and an hour between two gaps is drawn as wide as its hour.
    - **Doubted flow:** a set-aside forecast is dashed, with no area under it.
    - **Measured dot:** labeled on screen only when it is off the scale or the forecast is set aside; otherwise the label is for screen readers.
  - The layout is the same at every width, except that from 700 px (a container query) a row's name, value and notes share one line.
  - **Selected hour:** a line through the rows, with the hour in a chip above them. Its status, light and fog are in the day bars' line.
  - **Rule sets:** only the selected rule set's limits are drawn in the rows, and only it has day bars.
- **Rule set editor** (`src/features/rules/`): name, boat classes, limits, an optional daylight window and an optional flow gauge.
  - A collapsed "How some clubs word their limits" section lists cited examples from `limitExamples` (`packages/core/src/rules/examples.ts`), grouped by topic. Every flow example names its gauge. Nothing in it fills in or applies a limit.
  - Each limit reads as the club words it: metric, wording ("at most", "below", "at least", "above"), number and unit. The unit defaults to the display units and can be any unit in `metricUnits`; it is kept as `enteredUnit`. `thresholdFromEntry` and `entryFromThreshold` (`packages/core/src/rules/entry.ts`) convert between what was typed and a `Threshold`, so a saved limit opens again exactly as entered.
  - `ruleSetDraft.ts` holds the form as strings and `checkDraft` turns it into a `RuleSet` or plain-language errors keyed by field: a missing number, more precision than the unit shows ("mph limits are whole numbers"), zero or less for flow, wind and rain chance, rain chance over 100%. The `RuleSet` schema is still parsed last as a backstop.
  - Removing a boat class removes the limits that applied only to it (`removeBoatClass`), and a note names them before anything is saved. A limit never widens to other classes: `checkDraft` refuses one that names a class the rule set doesn't have.
  - No limit values are prefilled. A new rule set starts with one "All boats" class and an empty-state prompt for the user's or club's limits.
  - The flow gauge choice appears only with a flow limit, listing the location's own gauge by name, then the rest of `/gauges/nearby`, then the gauge already named if it isn't among them (`flowGaugeOptions`). A gauge missing from the nearby list is shown by id. The default, "Each location's own gauge", stores no gauge. When a rule set names one, the web client sends it as `flowGaugeRefs`.
  - Saving a new rule set attaches it to the current location. Deleting one detaches it from every location first.
  - Reached from the summary's empty state ("Enter your club's limits") and the location bar ("Enter limits" or "Edit limits").
- **Several rule sets per location** (`src/features/rules/RuleSetBar.tsx`, `ruleSetChoice.ts`): a location can have any number of rule sets attached, and one rule set can be attached to several locations.
  - **Selected rule set:** one of them drives the headline, the day bars and the limit lines. Its buttons are marked with `aria-pressed` and a check mark. The choice is stored per location in preferences (`selectedRuleSetIds`); without one, it's the location's first.
  - **Boat class:** chosen per rule set and stored in preferences (`boatClassIds`), so the choice follows the rule set to every location. Without one, it's the rule set's first class.
  - **Side by side:** every attached rule set is evaluated. Only the selected one gets day bars. Each gets its own notices (no limits for the class, or a limit no source here can check), and the summary gives each other rule set one sentence.
  - **Managing them:** the bar adds a new rule set or attaches one already stored. The editor's "Remove from [location]" detaches a rule set, and "Delete rule set" removes it everywhere.
  - **Flow gauges:** the conditions request asks for every attached rule set's named flow gauge, at most 5 (the API's limit). A rule set past the cap shows its flow limit as unknown.
- Map with Leaflet (react-leaflet), OpenStreetMap tiles, respecting the tile usage policy and attribution. The tile URL is configurable (`VITE_TILE_URL`), as the policy asks, and Leaflet loads lazily because it needs `window`.
- **Location setup** (`src/features/location-setup/`): pick a point on the map or use the browser's location, then choose a gauge from `/gauges/nearby`. "Look farther away" adds the gauges within 50 km (`gaugesInReach`), for a gauge well up or down the same river. It adds to the list and never replaces it or changes the suggestion, because USGS answers stop at 500 sites, so a wide search near a city can lack close gauges. `defaultGauge` (`packages/core/src/geo/defaultGauge.ts`) suggests the nearest gauge reporting flow, else gauge height, else water temperature; with none, the suggestion is weather-only. The user can pick any listed gauge or weather-only. Each gauge shows its distance and what it reports. Saving waits for the gauge list, so the saved choice is one the user saw.
- **PWA** via `vite-plugin-pwa` (`vite.config.ts`): a web app manifest, and a service worker that precaches the app shell and fonts so the app opens offline. It doesn't cache API responses.
  - **Icons** are drawn in `public/icon.svg` and exported as PNGs at 512, 192 (`icon-*.png`) and 180 (`apple-touch-icon.png`). The waves stay inside the maskable safe zone, so the 512 doubles as the maskable icon.
  - **Offline:** each successful `/conditions` load is kept on the device (storage key `:last-conditions`, one copy per saved location, for the same location and gauges). When the device is offline or a load fails, the last copy is shown under a notice saying why and when it was loaded ("Offline. Showing conditions loaded 3 h ago, at 9:00 AM."). Evaluation runs against the current time, so readings in an old copy go stale and their hours read as unknown. `shownConditions` (`src/features/conditions/lastLoaded.ts`) decides what is shown.
  - **Updates:** the app opens from the service worker's copy, and a new build is fetched in the background and takes over at once. `watchForNewVersion` (`src/lib/appUpdate.ts`) then reloads the page, so a new version shows within seconds of opening the app and not one visit late. While location setup or the rule set editor is open (`useHoldUpdate`) it waits until that closes. It also looks for a new version each time the app comes back into view, because an installed app can go for days without loading a page.
  - **Missing files:** a new service worker deletes the old build's files, so a page still running the old build can ask for a map file that is gone. `loadOnDemand` (`src/lib/loadOnDemand.ts`) wraps those imports and reloads the page to get the new build (#165).
    - It reloads at most once per file until that file loads, recorded in `sessionStorage`. If the record can't be kept, it never reloads.
    - It doesn't reload while the rule set editor is open or anything is entered in location setup (`useUnsavedEntry`), or when the page itself can't be reached.
    - When it doesn't reload, a message with a "Reload page" button takes the map's place. A new file loaded on demand must go through `loadOnDemand`, inside its own boundary.
  - **Clock:** `useNow` (`src/lib/useNow.ts`) updates each minute, and at once when the page becomes visible or returns from the back/forward cache, because phones pause timers in the background. Conditions are never judged by a clock older than their load time (`notBefore`).
- Accessibility: status must never be communicated by color alone. Use labels, patterns, or icons alongside color.

## Native path (later)

`apps/mobile` with Expo, reusing `packages/core` and the typed API client. Notifications require server-side scheduled evaluation, which requires rule sets on the server, which requires accounts. Sequence: accounts, server-stored rule sets, scheduled jobs, push notifications. Club-published rule sets come after accounts.

## Testing

Test files sit next to the code they test as `*.test.ts` or `*.test.tsx`. `pnpm test` runs every package as a Vitest project from the root config. Biome lints and formats code and config, but not Markdown. Database tests use PGlite (decision 0016): `createTestDatabase()` in `apps/api/test/database.ts` gives a fresh in-memory Postgres with the committed migrations applied, so no test needs Docker.

- **core:** unit tests for every conversion and evaluation rule, including edge cases (missing values, boundaries, boat class scoping, multiple rule sets, forecast vs observed flow, darkness).
- **adapters:** tests against recorded fixtures in `apps/api/test/fixtures/`. No live network calls in tests, the pre-push check, or CI.
- **api routes:** tests with adapters stubbed by fixtures, covering partial failure.
- **web:** component tests for timeline and thresholds with fixture data.
- Fixture recording is a script (`pnpm fixtures:record`) run manually, never in the pre-push check or CI.
- Historical fixtures from notable past days double as backtesting cases, recorded with `pnpm fixtures:record-case` into `test/fixtures/cases/` (see `backtesting.md`).

## Tooling

- pnpm workspaces. Exact versions pinned in `package.json`; no `^` ranges.
- Biome for linting and formatting.
- Vitest for tests.
- TypeScript strict mode everywhere, no `any` without a comment explaining why.

## Hosting (MVP)

Decision 0017: one Vercel project (Hobby plan) with the web build at `/` and the API as Vercel Functions at `/api/*`, and Postgres 18 on Neon's free plan.

- **Project config:** `vercel.json` defines three services. `web` builds `apps/web` with Vite and serves `dist`. `api` runs `apps/api/src/vercel.mjs` as Vercel Functions. Requests to `/api/*` go to `api`, and everything else to `web`, so the browser sees one origin and the API needs no CORS.
- **Daily job:** the `jobs` service runs `apps/api/src/dailyForecasts.mjs`. Its `schedule/v1beta` trigger makes it private: it has no address, and only Vercel's scheduler calls it, daily between 18:00 and 18:15 UTC (`schedules` in `vercel.json`). It answers 500 if any forecast was missed, which shows in the schedule's history in Vercel, and the reason is in `error_events`. Vercel doesn't retry it, and preview deployments don't run it.
- **Entry points:** `apps/api/src/bootstrap.ts` builds the app. `index.ts` serves it with `@hono/node-server` for local development. `vercel.ts` exports it for Vercel, mounted under `/api` because Vercel passes the prefix through (the Vite dev proxy strips it). Vercel's entry point is `vercel.mjs`, which only re-exports `vercel.ts`. Vercel's builder type-checks a `.ts` entry point with the project's TypeScript through its JavaScript API, which TypeScript 7 doesn't have, so a `.ts` entry fails the build. Type checking runs in CI and the pre-push check instead.
- **Configuration:** both entry points validate the environment the same way and log each problem by variable name, never its value. Locally the process exits. On Vercel the function fails to start, so it serves nothing.
- **Database connection:** the deployed API uses Neon's pooled connection string (the host with `-pooler`), with prepared statements off and at most 5 connections per function instance (`POOLED_CONNECTION` in `bootstrap.ts`). Create the Neon project in AWS `us-east-1`, near Vercel's default function region (Washington, D.C.).
- **Environment (Vercel project settings):** `DATABASE_URL` (pooled), `NWS_USER_AGENT`, and optionally `USGS_API_KEY` and `GEOCODING_ENABLED`. Never in the repository.
- **Migrations:** run from a machine with the repository, against Neon's direct (unpooled) connection string, because Neon advises against schema changes through the pooler: `DATABASE_URL='<direct URL>' pnpm db:migrate`. Run them before deploying code that needs them. Re-running is a no-op.

### Deploying

The owner's steps; they need accounts, so an agent can't do them. Free tiers only (0015).

1. **Neon:** create a free project on Postgres 18 in AWS `us-east-1`. Copy both connection strings: direct and pooled (Connection pooling on).
2. **Migrate:** from a checkout of `main`, run `DATABASE_URL='<direct URL>' pnpm db:migrate`.
3. **Vercel:** on the Hobby plan, import the GitHub repository with the repository root as the root directory, so `vercel.json` applies. Check that the project's Node.js version is 24.x.
4. **Environment variables** (Production and Preview): `DATABASE_URL` set to the pooled URL, and `NWS_USER_AGENT` set to the app name and a contact email. Preview deployments then share the production database. That's acceptable while migrations are run by hand. A deployment keeps the variables it was built with, so redeploy after adding or changing one. Without them, every `/api` request fails with `FUNCTION_INVOCATION_FAILED`, and the runtime log names each missing variable.
5. **Deploy** from `main`. Check that `https://<project>.vercel.app/api/health` answers `{"status":"ok"}` and that the app loads conditions for a real location.
6. **Phone:** open the URL, add it to the home screen, and load conditions for a real location. This is M8's acceptance.
7. **Measure** and record on the deploy issue:
   - **Cold start:** after at least 15 minutes without traffic, run `curl -s -o /dev/null -w '%{time_total}\n' <url>/api/health`, then a conditions request.
   - **Active CPU per request:** Fluid Active CPU and Function Invocations on the Usage page, against the 4 hours a month on Hobby. The CLI's `vercel metrics` needs Observability Plus, which Hobby can't buy.
8. **Errors:** confirm rows appear in `error_events` (see Error logging).

Later schema changes: run `pnpm db:migrate` against the direct URL before merging code that needs them.

