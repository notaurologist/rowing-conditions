# 0038: Name active NWS alerts under the headline

Status: Accepted (December 24, 2026, in #171). Adds one line to the screen 0035 trimmed.

## Context
Weather alerts were shown only at the bottom of the page, below the chart and the readings. On December 24, 2026 a Flood Watch, a Flood Warning and a Wind Advisory were active at Montague, and nothing at the top said so.

## Decision
Jason chose a line that names every active alert. The full details stay where they are.

- One line directly under the headline names them in NWS's words, most severe first, each name once: "NWS alerts: Flood Warning, Flood Watch, Wind Advisory". It links to the details, and shows with or without limits.
- It reports what NWS issued. It gives no advice and doesn't change the headline or any status (0001).
- An alert is named until its end time passes, including one that starts later or has no end time.
- Nothing shows when NWS answered with none.

Defaults chosen while building, which Jason can change:

- A failed request reads "NWS alerts couldn't be loaded".
- A list kept from an earlier check gives its age: "NWS alerts, as of 3 h ago: …", or "Couldn't check for new NWS alerts (last checked 3 h ago)" when it has none to name.
- A check that worked but is over an hour old, as in a saved copy or a page left open, also gives its age: "NWS alerts, as of 5 h ago: …" or "NWS alerts last checked 5 h ago".
- Alerts in a copy saved before the app recorded how the request went (#161) read "NWS alerts, may be out of date: …".
- The box is neutral in color, so it doesn't read as a status.

## Consequences
- The chart starts lower while alerts are active: about 80 px for three alerts on a 375 px screen, and more for a long list. The headline doesn't move.
- The line can name an alert that starts tomorrow without saying so; the details give the start.

## Outcome
- 2026-12-24: Built in #171. Checked with that day's live Montague alerts.
- 2026-12-24: The box became an underlined line in the headline's block, still neutral in color. When the answer is only probable, its reason now comes first, as in the mockup Jason approved (#184, 0039).
