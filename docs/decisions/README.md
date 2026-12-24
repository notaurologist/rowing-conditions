# Decision Records

One file per decision. Format: context, decision, consequences. Never edit a past decision to reverse it; add a new record that supersedes it and note that in the old one. Each record ends with an Outcome: what happened afterwards, dated, with links. Add to it when a decision is kept, dropped, reversed or proved wrong.

0021 to 0035 were decided in GitHub issues and PRs from October 25 to 28, 2026, and written up here on December 19, 2026. Each record's status gives the date and issue where it was decided.

| # | Decision | Status | Outcome |
|---|---|---|---|
| 0001 | Conditions, not verdicts | Accepted | Kept |
| 0002 | TypeScript monorepo with pnpm workspaces | Accepted | Kept; mobile app not started |
| 0003 | Hono for the API | Accepted | Kept |
| 0004 | Postgres with Drizzle | Accepted | Kept |
| 0005 | React, Vite, and visx for the web app | Accepted | Kept; Leaflet added for the wind map |
| 0006 | Fetch on demand with caching, no scheduled jobs in MVP | Accepted | Kept, with one daily job since #170; notifications not built |
| 0007 | USGS Water Data APIs v1, not legacy WaterServices | Accepted | Kept |
| 0008 | SI units internally | Accepted | Kept |
| 0009 | Biome for linting and formatting | Accepted | Kept |
| 0010 | Web PWA first, architected for a native app | Accepted | PWA shipped; native app not started |
| 0011 | Limits organized as per-club rule sets | Accepted | Kept; club-published rule sets not started |
| 0012 | NWPS flow forecasts in the MVP | Accepted | Forecast set aside when 25% off the gauge (#131, 0020) |
| 0013 | Node 26, Zod 4, and local Postgres via Docker Compose from M4 | Accepted; Node part superseded by 0017 | Zod 4 and local Postgres 18 kept |
| 0014 | Toolchain versions at M0 | Accepted; Node 26 superseded by 0017 | Node 24 since 0017; other versions unchanged |
| 0015 | Free-tier CI plus local pre-push checks | Accepted | Kept |
| 0016 | PGlite for automated database tests | Accepted | Kept |
| 0017 | Vercel for the web app and API, Neon for Postgres | Accepted | Deployed and kept; no usage re-check on record |
| 0018 | Record API errors in Postgres | Accepted | Kept; location leak fixed (#115) |
| 0019 | Historical weather for backtesting from Open-Meteo and the IEM ASOS archive | Accepted | Used for five replays (#118) |
| 0020 | Degrees of certainty, and "probably within" | Accepted; texture superseded by 0035 | Kept; drawn in the day bars since #185 |
| 0021 | USGS readings with an unreliable qualifier count as unknown | Accepted | Kept |
| 0022 | Estimated readings count as unknown | Accepted | Kept; winter not checked |
| 0023 | Current weather from the nearest station within 30 km and 2 hours | Accepted | Kept; thresholds unchanged |
| 0024 | The rowing meteogram and design tokens | Accepted; look replaced by 0039 | Kept; trimmed by 0035 |
| 0025 | A measurement replaces the forecast for the current hour | Accepted | Kept; led to 0027 |
| 0026 | No feedback channel and no formal testers | Accepted | Kept |
| 0027 | Hold a reading for 3 hours, and set aside a forecast more than 25% off the gauge | Accepted | Kept; 0020 made set-aside hours "probably within" |
| 0028 | Leave out the water temperature card at a gauge that doesn't measure it | Accepted | Kept; not checked in a browser |
| 0029 | Status symbols that describe position, not ✓ and ✕ | Superseded by 0035 | Replaced by a solid-color strip |
| 0030 | Show negative flow as flowing backward, and never compare it | Accepted | Kept |
| 0031 | Name the app Launch Window | Accepted | Kept |
| 0032 | Fog as context: the NWS fog call and the dew point gap | Accepted | Kept; steam fog not taken up |
| 0033 | Keep each NWPS flow forecast for 400 days | Accepted | Kept; replays don't use it yet (#139) |
| 0034 | Wind along a course, out and back | Superseded by 0035 | Removed; the question is answered by the river map (0041) |
| 0035 | A personal tool: the main screen keeps the answer and the meteogram | Accepted | Kept; alerts line added by 0038; strip replaced by 0040 |
| 0036 | A flow forecast above 75% of a maximum limit is only probably within | Accepted | Built; no live case yet |
| 0037 | Check a new forecast by its first step, and doubt one the gauge can't confirm | Accepted | Built; no live case yet |
| 0038 | Name active NWS alerts under the headline | Accepted | Built; checked against live alerts |
| 0039 | Solid color bands, a second font, and slate blue in dark mode | Accepted | Built |
| 0040 | A bar for each day's hours, and measurement sources behind a tap | Accepted | Built |
| 0041 | A river map with a boat to move along it | Accepted | Built |
