# 0012: NWPS flow forecasts in the MVP

Status: Accepted (October 2026)

## Context
Flow forecasts were planned for after the MVP. Local clubs already rely on NOAA National Water Prediction Service hydrographs, which show observed flow and a multi-day forecast, and flow is often the deciding rule. NWPS offers a public API.

## Decision
Add an NWPS adapter in the MVP. Where a gauge has a forecast, the timeline evaluates flow per hour from it; otherwise the latest observation applies, labeled as such.

## Consequences
- One more adapter and milestone (M2b).
- Gauges must be linked across USGS and NWPS to avoid duplicates.
- NWPS has no historical observations, so backtesting stays on USGS data.

## Outcome
- 2026-10-26 and 27: At Montague (MNTM3) NWPS's forecast ran about half the gauge one day and about double the next, likely from dam and pumped-storage releases (#82). Since #131 (2026-10-27) a forecast more than 25% off the latest reading is set aside; since 0020 hours that meet every limit on it are "probably within".
- 2026-10-27: Jason chose to keep each fetched NWPS forecast for 90 days to measure how often it misses (#81, #138). Using them in replays is still open (#139).
- 2026-12-24: Kept 400 days instead, and fetched daily (0033, #170).
