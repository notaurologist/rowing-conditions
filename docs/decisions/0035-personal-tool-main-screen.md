# 0035: A personal tool: the main screen keeps the answer and the meteogram

Status: Accepted (October 28, 2026, in #148). The status strip, its exception to hard rule 9, and the removal of a per-day list are superseded by 0040. Supersedes 0029, 0034, and the texture for "probably within" in 0020. Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
After 0026, the app is a personal tool. The main screen had grown: a "Dawn to dusk" day list, notes under the chart, an hourly values table, About and an intro, and the course tool. The change came straight from Jason, with no issue.

## Decision
- The main screen keeps only the answer and the meteogram. The headline drops the rule set's name; the probable window gets one short reason; the "Forecasts can be wrong" caveat stays.
- Removed: the day list, the chart notes, the hourly table, About and the intro, and the course tool (editor, course wind, `/course/snap`, the Overpass adapter).
- The status strip is solid color only (green within, light green probably within, light red outside, gray unknown), built from the same dawn-to-dusk periods as the windows. Screen readers get the spans in words.
- Hard rule 9 gets one exception for the strip, as Jason's call.

## Consequences
- Saved locations with a course still load; the course is dropped on the next save.
- PRODUCT, ARCHITECTURE, DOMAIN and DATA_SOURCES updated in the same change.

## Outcome
- 2026-10-28: Built in #148 and kept. The wind map (#149) was added under the chart the same day.
- 2026-12-16: Two sentences in DOMAIN.md still described notes #148 removed; found by #156 and removed in #157, as Jason decided on #154.
- 2026-12-24: One line added under the headline, naming active NWS alerts (#171, 0038).
- 2026-12-24: The status strip was replaced by a bar for each day, with words, and hard rule 9 has no exception again (#185, 0040).
- 2026-12-24: The river map with a boat replaced the wind map where the river's shape is available (#186, 0041).
