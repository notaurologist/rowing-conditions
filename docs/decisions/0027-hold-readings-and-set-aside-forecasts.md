# 0027: Hold a reading for 3 hours, and set aside a forecast more than 25% off the gauge

Status: Accepted (October 27, 2026, in #117 and #82). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
- **Held readings (#117).** Without a flow forecast, the latest reading stood in for all 48 hours. Backtesting found 10 days from April to October 2026 when Montague was within 20 kcfs at 6 a.m. and over it later that day, with rises of up to 6,900 cfs in an hour, from dam releases upstream.
- **Disagreeing forecasts (#82).** The NWPS forecast at Montague (MNTM3) ran about half the gauge on October 26 and about double on October 27. NWPS's own observed series matched USGS, so the forecast itself was off, likely from releases at Turners Falls dam and the Northfield Mountain pumped-storage station.

## Decision
Jason chose the numbers from 19,641 Montague readings (April to October 2026): flow moved more than 25% within 3 hours of a reading 26% of the time.
- Without a flow forecast, the latest reading stands in only for hours that start within 3 hours of it, the same as its maximum age. Later hours are unknown, with "no forecast" as the reason.
- If the flow forecast for the hour of the latest flow measurement is more than 25% from that measurement, the forecast is set aside and flow works as at a gauge with no forecast. Only a usable measurement from the current hour or the one before counts. Flow only.

## Consequences
- Two new unknown reasons in core, worded in the summary and backtesting report.
- `docs/DOMAIN.md` states both numbers, and `domainValues.test.ts` (#156) checks them against the code.

## Outcome
- 2026-10-27: Built in #131. The same day decision 0020 made hours that meet every limit on a set-aside forecast "probably within" instead of unknown, and #147 saw a live set-aside at Montague (4,200 cfs forecast, 2,430 measured).
- Kept; both numbers unchanged as of 2026-12-19.
- 2026-12-24: Decision 0037 (#169) also compares a new forecast by its first step, when it starts after the reading's hour. The 25% and the age of a usable reading are unchanged.
