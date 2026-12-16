# Studio settings

Read by every skill in the `praxis` plugin. Launch Window is a repo-first project: its record is in this repo and its GitHub issues, so each value points at a file, a section or an issue. Adopted 2026-12-16 (#150).

| Key | Value |
|---|---|
| Record | repo |
| Project | Launch Window (internal name `rowing-conditions`, see `docs/PRODUCT.md`) |
| Division | fitness. The closest fit: the app reports river and weather conditions for rowing rather than planning training, so of the fitness experts the rowing coach applies, with the core applied statistician (forecast uncertainty, "probably within") and the UX and accessibility lead. The physiology and strength experts don't |
| Premise | A web app that shows rowers 48 hours of river flow, water temperature, wind, weather and daylight for one body of water, against limits the rower or club sets. Never a verdict |
| Design doc | `docs/PRODUCT.md` |
| Rules | `AGENTS.md`, Hard rules and Conventions; `docs/DOMAIN.md`, How the app applies limits |
| Plan logic | none (not a training app) |
| Formulas | `docs/DOMAIN.md`, How the app applies limits and Units (combined air plus water temperature, the value at a limit, daylight) |
| Formula tests | `packages/core/src` (`evaluation/`, `units/`, `daylight/`, `rules/`); `pnpm --filter @rowing/core test` |
| Data | Recorded fixtures in `apps/api/test/fixtures/`; backtesting cases per `docs/backtesting.md` |
| Glossary | `docs/DOMAIN.md` (domain terms: flow, gauge height, rule set, boat class, threshold) |
| Sources | `docs/DOMAIN.md`, Sources (numbered, cited inline); data sources in `docs/DATA_SOURCES.md` |
| Sourcing | fitness rules, plus: official data docs (USGS, NOAA NWPS, NWS) before anything else for adapters, and published club or governing-body safety policies for limits |
| Decisions | `docs/decisions/`, one numbered record per decision, indexed in its README. A question that needs Jason's call is an issue labelled `decision` until it is recorded there |
| Open questions | #154 (pinned, "Waiting on Jason"): every question, unchecked item and shipped default. A big one also gets its own issue, linked there |
| Prototype log | none |
| Fact audits doc | `docs/checks/`, one file per run named `YYYY-MM-DD-<what>.md` |
| Design checks doc | `docs/checks/`, one file per run named `YYYY-MM-DD-<what>.md` |
| Experts doc | none |
| Repo | notaurologist/rowing-conditions, ~/src/rowing-conditions |
| Waiting-on issue | #154 |
| Milestones | none open; `docs/MILESTONES.md` is the record of how the app was built |
| Local tests | `pnpm check` (lint, typecheck, tests; the pre-push hook and CI run the same) |
| Story | none |
| Eras | none |
| Naming rule | none |
| Banned words | "safe", "unsafe", "go / no go", and any wording that tells the rower whether to row (AGENTS.md hard rule 1) |
| Toy home | repo |
