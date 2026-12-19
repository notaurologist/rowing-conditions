# 0030: Show negative flow as flowing backward, and never compare it

Status: Accepted (October 27, 2026, in #116). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
USGS 01161280 at Northfield reports negative flow, from the Northfield Mountain pumped-storage station and the Turners Falls dam pool. The app treated it as missing (#116).

## Decision
Accept and show negative flow, with a note that the river is flowing backward, but don't compare it against limits. For evaluation it is unknown, like a reading with a disqualifying qualifier.

## Consequences
- A `reversedFlow` qualifier on USGS and NWPS observations; those hours are unknown with that reason.

## Outcome
- 2026-10-27: Built in #135 and kept. Backtesting found 50 negative readings at Northfield from October 23 to 26, down to −4,890 cfs, and 189 in July (#118).
