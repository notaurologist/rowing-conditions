# 0025: A measurement replaces the forecast for the current hour

Status: Accepted (October 26, 2026, in #75). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
On October 26, 2026 the gauge at Montague measured 7,440 cfs while a 22-hour-old NWPS forecast still said 3,183 for that hour, and the app showed a window the river had already closed (#75).

## Decision
Jason decided that actual readings override the forecast. A reading only covers the present, so for the current hour the latest measurement of each metric replaces the forecast: the gauge's flow, gauge height and water temperature, and the station's air temperature and wind. Later hours keep the forecast. Only a measurement from the current hour or the one before counts, and a forecast issued after the measurement keeps its value.

## Consequences
- `withLatestMeasurements` (`apps/api/src/services/latestMeasurements.ts`) applies it to `/conditions` and to each rule-set flow series.
- Details are in `docs/DOMAIN.md`, "Measured now beats forecast for now".

## Outcome
- 2026-10-26: Built in #83 and kept.
- 2026-10-27: Checking #75 found the NWPS forecast at Montague about half the gauge (#82), which led to setting aside a forecast more than 25% off the latest reading (decision 0027).
