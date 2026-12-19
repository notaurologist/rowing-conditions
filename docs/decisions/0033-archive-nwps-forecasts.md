# 0033: Keep each NWPS flow forecast for 90 days

Status: Accepted (October 27, 2026, in #81). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
NWPS and NWS publish only their current forecast, so how often a forecast misses can only be measured if the app saves each one when it fetches it (#81). Backtesting couldn't check whether NWPS anticipates dam releases at Montague (#117), and #82 found it far off the gauge.

## Decision
Record NWPS flow forecasts only, keep them 90 days, prune on write, and use them for backtesting for now. NWS weather forecasts are not recorded.

## Consequences
- A `forecast_archive` table, one row per gauge and issue time.
- Fetching is on demand (0006), so only forecasts fetched while someone viewed a location are kept.

## Outcome
- 2026-10-27: Built in #138 and kept. Replays don't read the archive yet (#139, open).
