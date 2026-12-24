# 0033: Keep each NWPS flow forecast for 400 days

Status: Accepted (October 27, 2026, in #81). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then. Changed 2026-12-24 in #170: kept 400 days instead of 90, and fetched once a day.

## Context
NWPS and NWS publish only their current forecast, so how often a forecast misses can only be measured if the app saves each one when it fetches it (#81). Backtesting couldn't check whether NWPS anticipates dam releases at Montague (#117), and #82 found it far off the gauge.

## Decision
Record NWPS flow forecasts only, keep them 400 days, prune on write, and use them for backtesting for now. NWS weather forecasts are not recorded.

## Consequences
- A `forecast_archive` table, one row per gauge and issue time.
- Forecasts are kept when someone views a gauge, and once a day for the gauges in use, soon after 18:00 UTC. The forecasts saved before that were issued around 15:00 to 17:00 UTC.
- A gauge is in use if someone viewed it in the last 90 days. That comes from the app's stored gauge lookups, which name only the gauge, so nothing new is recorded about anyone. At most 25 gauges are fetched, those with the most saved forecasts first.
- The job is a private Vercel function that only Vercel's scheduler can call, so there is no secret to keep. It uses Vercel Schedules, which are in beta, because Vercel now calls its older cron jobs a legacy feature. Those need a public address and a secret.
- A forecast is about 2.4 KB, so 25 gauges for 400 days is about 25 MB of Neon's 1 GB.

## Outcome
- 2026-10-27: Built in #138 and kept. Replays don't read the archive yet (#139, open).
- 2026-12-24: 58 days had left 8 forecasts for the main gauge, and the oldest would have been deleted in January. The daily fetch and the longer limit came from that (#170).
