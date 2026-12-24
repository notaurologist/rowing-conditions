# 0034: Wind along a course, out and back

Status: Superseded by 0035 (October 28, 2026). Accepted October 27, 2026, in #103. Written up on 2026-12-19 from the issue where it was decided; the decision itself was made then.

## Context
Wind matters differently depending on its angle to the boat: head, cross or tail wind by stretch of the course (#103).

## Decision
- A course is set by tapping the start and the turn on the map; the app follows the OpenStreetMap river centerline between them, and points can be dragged.
- Out and back is one line travelled both ways, with wind shown per leg ("Out: headwind on 60% of the course").
- Shore side and local rules are text notes on the course, not modelled.
- Context only, like light: it never affects status.

## Consequences
- An Overpass adapter and a `/course/snap` endpoint.

## Outcome
- 2026-10-27: Built in #140, then courses as a series of points with loops (#142, #143).
- 2026-10-28: Removed in #148 (decision 0035). #149 brought back a wind map with no course to set: "the part of the course tool removed in #148 that the owner used, without the course".
- 2026-12-24: The river map (#186, 0041) says how the wind meets a boat at a spot on the river, again with no course to set.
