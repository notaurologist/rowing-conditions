# 0028: Leave out the water temperature card at a gauge that doesn't measure it

Status: Accepted (October 27, 2026, in #124). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
The chart already left out the water temperature row at a gauge without a sensor, but the current conditions panel still showed an empty water temperature card (#124).

## Decision
The current conditions card follows the chart's rule: it is left out at a gauge that doesn't measure water temperature, unless a water or combined temperature limit needs it.

## Consequences
- The panel and the chart apply the same rule (`conditionRows`, `docs/ARCHITECTURE.md`).

## Outcome
- 2026-10-27: Built in #132 and kept. Not checked in a browser (#154).
