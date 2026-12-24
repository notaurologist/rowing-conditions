# 0024: The rowing meteogram and design tokens

Status: Accepted (October 26, 2026, in #77). Its colors, type and row layout are replaced by 0039. Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
The app worked but looked generic, with a chart that had no hierarchy (#77). Jason's references were Edward Tufte (dense, directly labeled, no chart junk), datavizproject.com (chart forms such as small multiples), Tableau (muted, colorblind-aware palettes) and Carrot Weather (big numbers, a rich dark theme), without Carrot's voice, since copy must stay neutral. He asked for one direction to show the chart as small multiples on a shared time axis.

## Decision
- The chart is a rowing meteogram: every metric on one shared time axis, each in its customary form (flow as a hydrograph, wind as a band from speed to gusts with arrows, temperatures as lines, rain chance as bars), with limits drawn on each row. It replaces the metric chips and "Pin as default".
- Design tokens (color, type, spacing, radius) and a small set of shared components in `apps/web/src/styles/`, with Source Sans 3 self-hosted.
- The main screen leads with the answer in words.

## Consequences
- `docs/PRODUCT.md` (48-hour timeline) and `docs/ARCHITECTURE.md` (design tokens) describe the convention.
- Status must still not be told by color alone (hard rule 9); the strip used symbols and words.

## Outcome
- 2026-10-26: Built in #78, #79 and #80, from the approved "Round 3" canvas, and kept.
- 2026-10-27 and 28: The strip's ✓ and ✕ were replaced (decision 0029), then the strip became solid color and the main screen was trimmed to the answer and the meteogram (decision 0035).
- 2026-12-24: New colors, a second font, and rows as solid bands with their values above the plot (#184, decision 0039). The room left before a limit is no longer tinted, and windows are no longer marked in the rows.
