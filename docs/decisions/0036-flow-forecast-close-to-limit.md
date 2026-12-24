# 0036: A flow forecast above 75% of a maximum limit is only probably within

Status: Accepted (December 24, 2026, in #168).

## Context
The app doubted a flow forecast only when it was more than 25% off the gauge (0027), then called anything at or under the limit plain within. On December 23, 2026, from about 6 to 9 AM, the gauge at Montague read about 20,800 cfs and the December 22 forecast said about 15,600, just inside 25%. The coming hours would have been plain within a 20,000 cfs limit, and the river was over it for most of that day.

An audit scored the 8 archived NWPS forecasts for Montague (0033) against the gauge. In daytime hours up to 48 hours ahead, flow was over 20,000 cfs in 12 of 22 hours where the forecast was 15,000 to 20,000, and in 0 of 100 where it was under 15,000. Only 3 of the 8 forecasts came near the limit, two of them on consecutive days. That shows the failure is real, not how often it happens.

## Decision
Jason chose the rule, the cutoff and the wording. When an NWPS flow forecast is within a maximum flow limit but above 75% of it, the hour is "probably within" (0020), with the reason "The flow forecast is close to the limit."

- 75% mirrors the 25% tolerance the app already accepts between forecast and gauge. It wasn't fitted to December 23.
- Forecast flow only. A gauge measurement, a reading held for the next hours, minimum limits and other metrics don't change.
- Exactly 75% stays plain within. Values are compared as displayed, in the limit's entered unit.
- An hour that is outside or unknown stays so. When the forecast also doesn't match the gauge, both reasons are given.

## Consequences
- Fewer plain within windows in high-water weeks.
- It won't catch every release: in 2026 flow once went from 3,500 cfs to over 20,000 in a day.
- Reasons for doubt are now a list (`DoubtReason` in core), each with its own words, so another can be added.
- `docs/DOMAIN.md` states the 75%, and `domainValues.test.ts` checks it against the code.

## Outcome
- 2026-12-24: Built in #168. Backtesting replays have no flow forecast, so they can't show its effect. No live case seen yet.
