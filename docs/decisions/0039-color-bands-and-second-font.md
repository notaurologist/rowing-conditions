# 0039: Solid color bands, a second font, and slate blue in dark mode

Status: Accepted (December 24, 2026, in #184). Replaces the colors, type and row layout of 0024. The chart itself, one meteogram on a shared time axis, stays.

## Context
The look from 0024 was one paper background with thin lines and nothing that stood out. Jason found it bland, "like reading an old newspaper". He chose a new look from six rounds of mockups. Strong versions of these colors were garish, a single plain background was too bland, and near-black in dark mode was too much.

## Decision
Jason approved these:

- Each reading is a solid band of its own color: flow blue, wind purple, air temperature clay, rain teal. Night is a slightly darker shade of the same color.
- A row's value for the selected hour is in large type above the plot, so it covers no line.
- Past a limit is hatched, with the line in the over-limit color.
- The headline and the alerts line sit on a solid block whose color never depends on the status.
- Light mode uses the quieter colors and dark mode slightly stronger ones, on slate blue.
- Barlow Condensed SemiBold (SIL Open Font License) for the headline and big numbers, self-hosted like Source Sans 3. It adds 15 KB.
- No rounded cards, pill buttons, gradients or tile rows.

Defaults chosen while building, which Jason can change:

- **Colors the mockup didn't have:** water temperature is green, gauge height slate blue and combined temperature stone.
- **Left out of the rows, as in the mockup:** the tint for the room left before a limit, the window edges, the twilight shade, and the measured dot's label unless the dot is off the scale or the forecast doesn't match the gauge. The strip still shows the windows, and the selected hour still gives its light in words.
- **A set-aside flow forecast** is dashed, with no area under it, and the readout calls it "NWPS forecast" in bold.
- **Missing hours:** a gap of 9 hours or more says "no value" in the row.
- **Wide screens:** the same rows in a column of 1180 px, with name, value and notes on one line.
- **Other screens:** controls have square corners and are 44 px tall. Location and rule set actions are links, so they don't compete with the answer. Current conditions and alerts are ruled lists.

## Consequences
- Every new reading needs a band, a night shade and a line color, checked for contrast in both themes.
- The status strip keeps its colors, some of them faint against the page, until #185 replaces it.

## Outcome
- 2026-12-24: Built in #184.
- 2026-12-24: The strip and its faint colors were replaced by the day bars (#185, 0040).
