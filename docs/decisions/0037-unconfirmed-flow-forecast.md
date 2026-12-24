# 0037: Check a new forecast by its first step, and doubt one the gauge can't confirm

Status: Accepted (December 24, 2026, in #169). Adds to 0027 and 0020.

## Context
A flow forecast more than 25% off the gauge is set aside (0027). When the two couldn't be compared, the forecast was trusted with nothing said. That happened in two cases:

- **Just after a new forecast.** NWPS forecasts start 1 to 3 hours after they're issued (all 8 archived ones do), and the check needed a forecast value for the reading's own hour. With the recorded forecast, a reading of 7,440 cfs and a 5,000 cfs limit, later hours were plain within until the check could run, then probably within.
- **Flagged or missing readings.** A reading that is estimated, ice-affected or null can't be compared. From March 1 to November 30, 2026, Montague's flow was flagged on 6 days in a row, June 3 to 8 (62 of 25,971 readings).

## Decision
Jason chose both rules and the wording.

- When the forecast starts after the reading's hour, compare the reading with the forecast's first step if that step is within 3 hours of the reading. More than 25% apart sets the forecast aside, as in 0027. As there, the reading isn't held, so hours before the forecast starts are unknown.
- When the latest flow reading is flagged or null, hours that use the flow forecast and are otherwise within are "probably within" (0020), with the reason "The gauge can't confirm the flow forecast."
- The 25%, and the rule that only a reading from the current hour or the one before counts, don't change.

## Consequences
- The first rule applies after every new forecast; the second is rare in season.
- Flow can change between the reading and the first step, so a forecast that is right about a fast rise can be set aside until the check uses the reading's own hour.
- A third `DoubtReason`, `forecastUnconfirmed`, which can come with "close to the limit" (0036).
- When the latest reading is too old, or there is none, the forecast is still used without a note. This decision doesn't cover that.
- `docs/DOMAIN.md` states the 3 hours, and `domainValues.test.ts` checks it against the code.

## Outcome
- 2026-12-24: Built in #169. No live case seen yet.
