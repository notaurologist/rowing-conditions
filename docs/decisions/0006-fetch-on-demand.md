# 0006: Fetch on demand with caching, no scheduled jobs in MVP

Status: Accepted (October 2026). Changed 2026-12-24: one scheduled job a day saves flow forecasts (0033, #170).

## Context
Only locations someone views need data. Scheduled fetching adds infrastructure that only notifications require.

## Decision
Fetch from sources when requested, cache normalized results in Postgres with per-source TTLs, serve stale data with a flag on upstream failure.

## Consequences
- Simple infrastructure; no workers.
- First request for a location is slower.
- Notifications will require scheduled jobs; revisit then.

## Outcome
- Kept; still no scheduled jobs. 2026-10-27: the forecast archive only holds forecasts fetched while someone had the app open, so it has gaps (#138).
- 2026-12-24: One exception added in #170: a daily job saves the flow forecast of each gauge in use, because NWPS keeps no old ones. Everything the app shows is still fetched on demand. Notifications not built: no outcome yet for that part.
