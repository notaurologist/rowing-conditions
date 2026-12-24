# 0041: A river map with a boat to move along it

Status: Accepted (December 24, 2026, in #186). Replaces the wind map (#149) wherever a river shape is available.

## Context
Jason found the old map useful because it "was showing how the wind would affect us while rowing". The course tool answered that but needed a course set up (0034). The wind map that followed needs no setup, but leaves the reader to compare arrows with the river (0035).

## Decision
Under the rain row, show the river's own shape around the location, with a small boat to drag along it and a button that turns it around. The heading says how the selected hour's wind meets the boat there: headwind up to 30° off the bow, cross-headwind to 60°, crosswind to 120°, cross-tailwind to 150°, then tailwind. Each range includes its last angle. With no wind forecast it says "Wind unknown".

- **Context only.** It never changes whether an hour is within limits.
- **One forecast wind for the whole map.** The caption says it isn't adjusted for banks or trees. Nothing on the map is about current, depth, dams or where rowing is allowed.
- **Source:** the USGS 3D Hydrography Program (3DHP), the replacement for the National Hydrography Dataset, which USGS stopped maintaining in 2023. The river is found from the location itself, so a far gauge, or none, makes no difference (`DATA_SOURCES.md`).
- **Storage:** the finished shape goes in the existing `source_cache` table for 180 days, so no migration is needed. It has its own endpoint, `/river`, and `/conditions` never waits for it.
- **Where there is no usable shape,** or it can't be loaded, the wind map stays in its place and says nothing about a river.

Defaults chosen while building, which Jason can change:

- **The boat starts** beside the location, rowing upriver. Its place isn't kept between visits.
- **A tap on the water** also moves the boat, for anyone who can't drag.
- **On a lake** the button gives a compass direction ("Rowing north"), because nobody rows "upriver" there.
- **Past an island** the boat takes the wider side, if that side is at least a quarter wider and no more than twice as long. USGS maps one line past each island, and it can be the narrow side. The other line is worked out from the river's outline (`mainChannel.ts`).
- **A wide lake keeps the wind map:** where the water is more than 1 km across, the mapped line through it isn't a way anyone rows.
- **The view** is 20 river widths across, between 1.5 and 4 km, with north up.
- **The location's label** is the name the person gave it. The river's name is the official one, and is left out where USGS has none.
- **The large arrow** points at the boat from upwind. Where it would be cut off by the map's edge or cover the location's mark, it leaves the boat downwind instead.

Changes from the mockup, after a fresh reviewer read the screenshots:

- **The boat** has a pointed bow, a square stern and a wake, because a shell pointed at both ends doesn't show which way it is going.
- **A dashed ring** around the boat shows it can be dragged.
- **The small arrows** are over the water as well as the land, so the water doesn't look sheltered.
- **A north mark** is in the corner, and the turn button has a turning icon.

## Consequences
- The map depends on how well USGS has mapped a place. Some harbors, dry rivers and recently surveyed areas have no usable line and keep the wind map.
- The line doesn't stop at a dam, because 3DHP doesn't mark dams on it.
- Leaflet stays, for the wind map and for choosing a location.

## Outcome
- 2026-12-24: Built in #186.
- 2026-12-24: Jason had the location's label kept clear of the boat's ring. It can now also go at the corners of its mark.
- 2026-12-24: The boat followed a narrow side channel where Jason rows the main one, so it now takes the wider side of an island. It can't be put in the narrower one.
