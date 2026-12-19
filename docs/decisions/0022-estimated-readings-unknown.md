# 0022: Estimated readings count as unknown

Status: Accepted (October 25, 2026, in #41). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
USGS marks some readings as estimated, most often during ice periods. An estimate is not a measurement, but treating it as unknown can leave a flow limit unknown for weeks in winter.

## Decision
Estimated readings count as unknown in evaluation, the same as ice-affected and equipment-malfunction readings. The value is still shown with its qualifier.

## Consequences
- While a gauge reports estimates, a flow limit can stay unknown for weeks.
- To be revisited during backtesting if winter estimates hide too much.

## Outcome
- 2026-10-25: Built with #10 (PR #55) and kept.
- 2026-10-27: Backtesting (#118) covered April to October only, so the winter case has not been checked: no outcome yet on that.
