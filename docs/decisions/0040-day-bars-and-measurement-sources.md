# 0040: A bar for each day's hours, and measurement sources behind a tap

Status: Accepted (December 24, 2026, in #185). Replaces the status strip of 0035, and with it the exception to hard rule 9.

## Context
The status strip was solid color with no words (0035). It broke the app's own rule that status is never shown by color alone, some of its colors were faint against the page, and its 48 hours on one line made two days hard to compare. Each measurement also carried its source, time and quality note, which made the list long and hid the few notes that matter.

## Decision
Jason approved these in a mockup:

- **One row per day** under the headline, on one shared clock, so 7 AM is in the same place on every row. Each row gives the day, its result in words, and a square-ended bar.
- **Statuses in the bars:** within and probably within are solid, outside is a quiet fill with an edge and its reason, and unknown is a dashed outline with no fill. None uses green or red.
- **One selected hour** for the bars, the chart and the map. It is changed by tapping or dragging on the bars or the chart, by arrows, or by keyboard. Scrolling the page doesn't change it.
- **Measurements** are a name and a number on one line. Where and when they were measured is behind one control.
- **What stays visible without tapping:** a value that is old, one a forecast stands in for, one its source flagged, and one that is missing. An unreachable gauge is named as that, and is not described as a location without a gauge.
- **Two differences from the mockup:** the selected hour's line carries its time, and "now" is a smaller mark of its own on today's row.

Defaults chosen while building, which Jason can change:

- **Several rule sets:** only the selected one gets day bars. The others keep their sentence under the headline.
- **No limits, or no rule set:** there are no bars, only the line for the selected hour.
- **Where it doesn't get dark,** the clock runs from midnight to midnight.
- **Today's row goes** once its light is over.
- **The first hour selected** is the window's first whole hour: 7 AM for a window from 6:47.
- **Bar labels:** a reason too long for its bar is left out, and is given when the hour is selected. The bar then says only "outside limits", "outside" or "unknown".
- **The selected hour's line** is at the start of its hour, in line with the clock's numbers. In the mockup it was half an hour later, next to "now".
- **The slider** is one native range input laid invisibly over the selected hour's words, for the keyboard and VoiceOver.
- **Moving the mouse over the chart** no longer changes the hour. It takes a click or a drag.
- **Trends** ("Rising 120 cfs per hour") moved behind the tap with the times they are worked out from. Reversed the same day; see Outcome.
- **"Old"** uses the maximum ages the limits already use.
- **Probably within** has a darker edge in light mode, because the approved blue alone is 2.6 to 1 against the page.

## Consequences
- Hard rule 9 has no exceptions again.
- "Show data freshness and source on every reading" in PRODUCT.md now means one tap away, with anything doubtful or missing still visible.
- The river map (#186) can use the same selected hour, which `TimelineSection` holds.

## Outcome
- 2026-12-24: Built in #185.
- 2026-12-24: Jason had the flow and gauge height trends put back in view, below their values. A fast rise matters to a rower, so it shouldn't need a tap.
