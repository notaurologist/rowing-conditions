# Decision Records

One file per decision. Format: context, decision, consequences. Never edit a past decision to reverse it; add a new record that supersedes it and note that in the old one. Each record ends with an Outcome: what happened afterwards, dated, with links. Add to it when a decision is kept, dropped, reversed or proved wrong.

| # | Decision | Status | Outcome |
|---|---|---|---|
| 0001 | Conditions, not verdicts | Accepted | Kept |
| 0002 | TypeScript monorepo with pnpm workspaces | Accepted | Kept; mobile app not started |
| 0003 | Hono for the API | Accepted | Kept |
| 0004 | Postgres with Drizzle | Accepted | Kept |
| 0005 | React, Vite, and visx for the web app | Accepted | Kept; Leaflet added for the wind map |
| 0006 | Fetch on demand with caching, no scheduled jobs in MVP | Accepted | Kept; notifications not built |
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
| 0020 | Degrees of certainty, and "probably within" | Accepted | Kept; strip is solid color since #148 |
