# 0032: Fog as context: the NWS fog call and the dew point gap

Status: Accepted (October 27, 2026, in #42). Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
Testers said on October 26, 2026 that fog prediction would be very useful. Research for #42 found the NWS grid's hourly visibility was one flat value or missing at 12 of 14 points checked, so it can't support a limit. A steam fog check from water temperature was proposed, but many gauges don't measure water temperature, and the nearest alternative gauge rule was still open.

## Decision
Jason chose to show the NWS weather layer's fog call for each hour as context ("Patchy fog (NWS)"), never affecting status, and air temperature minus dew point in the readout. No visibility limit and no water-minus-air gap for now.

## Consequences
- An hour the layer doesn't cover is "fog forecast unknown", never "no fog".
- Details are in `docs/DOMAIN.md`, "Fog".

## Outcome
- 2026-10-27: Built in #137 and kept through the #148 trim (in the readout). The steam fog check has not been taken up: no outcome yet.
