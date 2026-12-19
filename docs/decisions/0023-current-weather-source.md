# 0023: Current weather from the nearest station within 30 km and 2 hours

Status: Accepted (October 26, 2026, in #19). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
The NWS API offers both station observations and the grid forecast. A station measures conditions, but stations are mostly airports, can be far from the water, and report late (Chicopee's latest was 2 hours old when checked).

## Decision
Current weather comes from the nearest station's latest observation if it is within 30 km and no more than 2 hours old, labeled with the station name and distance. Otherwise it is the grid forecast's value for the current hour, labeled as a forecast. Evaluation uses the hourly forecast throughout. The thresholds are starting values to tune in backtesting.

## Consequences
- The current conditions panel can show either a measurement or a forecast, and says which.
- Details are in `docs/DATA_SOURCES.md`, "Current conditions".

## Outcome
- 2026-10-26: Built in the NWS adapter (#20) and kept. Since #75 (decision 0025) the station's air temperature and wind also replace the forecast for the current hour in evaluation.
- 2026-10-27: In the `data-gap-2026-06-09` replay, Orange's reports stopped and current weather fell back to the forecast, labeled as such (#118). The 30 km and 2-hour thresholds were not changed.
