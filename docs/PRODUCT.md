# Product Spec

Status: Draft v0.2
Name: Launch Window (decided in #43, October 2026; decision 0031). Internal names (repository, packages, storage keys) stay `rowing-conditions`.

## Overview

A web app (native app later) that helps rowers decide whether and when to row on a specific body of water in the next 48 hours. It combines river flow, water temperature, wind, weather, and daylight into a single view, and highlights time windows that fall within limits the user or their club defines.

## Problem

Before an outing, rowers check several separate sources: a USGS gauge page for flow and water temperature, a weather app for wind and gusts, and something else for sunrise and sunset. Club safety rules then have to be applied mentally against those numbers. This is tedious, easy to get wrong, and matters most early in the season, when water is high and cold.

## Target users

- **Primary:** individual rowers (scullers and sweep rowers) on rivers and lakes, checking conditions before an outing.
- **Secondary:** coaches and club safety officers who apply club rules to decide whether crews go out.

The MVP is built for the primary user. Club features come after the MVP and are the most likely paid tier.

## Core principle: conditions, not verdicts

The app reports conditions and compares them against thresholds the user enters. It never declares conditions "safe" or "unsafe," and never recommends whether to row.

Reasons:

1. Official rowing bodies do not publish universal numeric limits. Real rules are set locally by clubs and vary widely (see `DOMAIN.md`).
2. Safety judgments depend on factors the app cannot see: crew experience, boat type, launch coverage, local hazards.
3. It keeps liability low.

Implications for all features and copy:

- No default thresholds that imply safety. When a rule set is empty, prompt the user to enter their own or their club's limits.
- Use neutral language: "within your limits" / "outside your limits," never "safe" / "unsafe" / "good to go."
- Every reading's source and time are one tap away, under "Where and when these were measured" (decision 0040). Stale or missing data must be obvious, never silently hidden: a value that is old, that a forecast stands in for, or that its source flagged says so beside the value, without a tap.

## MVP scope

### 1. Location setup

- Search for or pick a location on a map.
- The app finds the nearest flow gauge and weather forecast point.
- The user can override the gauge, since the nearest gauge is not always the relevant one (dams and tributaries can change conditions). Gauges farther than 25 km are listed on request, since a club's gauge can be well up or down the river.
- Locations without a gauge (most lakes and ponds) work in weather-only mode.

### 2. Current conditions

- Flow (discharge) and gauge height, with trend (rising, falling, stable) and rate of change, and forecast flow where available.
- Water temperature, where the gauge reports it. Listed first, since cold water is the most significant temperature risk, but styled like the other readings: emphasis read as a selection and as the app judging which reading matters (October 2026).
- Wind speed, gusts, and direction.
- Air temperature.
- Sunrise and sunset.
- Active weather alerts, named in one line under the headline that links to the details below the readings (decision 0038).
- Each reading is a name and a number on one line, with the trend of flow and gauge height below. Its source, time and quality notes are behind one control. A gauge that can't be reached is named as that, not as a location without a gauge.

### 3. 48-hour timeline

The centerpiece of the product. The main screen leads with the answer (the next window within the selected rule set's limits), then a bar for each day's hours, then the chart. When NWS has alerts out, one line between them names each one in NWS's words. It reports what NWS issued and changes neither the answer nor any status. When the alerts couldn't be checked, or the last check is old, the line says so. The chart carries the rest: when each limit is reached and why an hour is outside are read from the rows, not written out.

The chart is a **rowing meteogram**: every element on one shared time axis, each in its customary form, so nothing has to be switched on to be seen (decided in #77, October 2026; decision 0024).

- **River flow** as a hydrograph, wind as a band from sustained speed to gusts with direction arrows, air and water temperature as lines, and rain chance as bars.
- **Rows:** each reading is a solid band of its own color, edge to edge, with its name and its value for the selected hour above the plot (decision 0039). Night is a slightly darker shade of the same color.
- **Limits:** each limit is a labeled line on its row. Where the forecast is past it, the space between them is hatched and the forecast's line changes color.
- **Degrees of certainty** (decision 0020): every status rests on forecasts that can be wrong, and every answer says so: "Forecasts can be wrong. Check conditions on the water before you go." Where the app has a named reason to doubt a value, such as a flow forecast that doesn't match the gauge, that the gauge can't confirm because its latest reading is flagged or missing (decision 0037), or that is above 75% of a maximum flow limit (decision 0036), hours that meet every limit on it are **probably within**: offered as a window ("Probably within limits tomorrow, 7 AM to 2 PM"), with a one-line reason ("The flow forecast doesn't match the gauge.", "The gauge can't confirm the flow forecast.", "The flow forecast is close to the limit.", or two of them), drawn in a lighter blue than hours within in the day bars. When probable hours follow a window directly, the answer gives both, with the same reason ("Within limits now, probably until 2 PM"). When unknown hours follow, it says so ("Within limits now, unknown after 10 AM"), and when the forecast stops there, it says that. A plain "until" means a limit is reached or the rowing day ends (#167). When no hour is within and some are unknown, the answer says "No hours known to be within", not "No hours within".
- **Day bars** (decision 0040): one row for each day, under the headline, with the day's result in words ("Within 7 AM to 12 PM, 4 to 4:55 PM", "No hours within limits", "Unknown") and a bar. The days share one clock, from the earliest first light to the latest last light, so the same hour is in the same place on every row. Hours within and probably within are solid, outside is a quiet fill with its reason ("outside limits: flow, wind"), and unknown is a dashed outline. They cover the same dawn-to-dusk periods as the windows, cut to the minute. Below them, the selected hour is given in words with its status and reason. "Now" has its own small mark on today's row. With several rule sets attached, the bars and the rows' limits are the selected one's.
- **Latest measurements** are shown as dots against the forecast lines, so a forecast that has drifted from what's measured is visible. A dot has its value and time beside it when it is off the scale or the forecast doesn't match the gauge. The lines start at the first forecast hour rather than joining the dot. A measurement far off the forecast's scale sits at the row's edge with an arrow.
- **Fog** is the NWS forecaster's call for each hour, in words ("Patchy fog (NWS)"), beside the selected hour, with the air temperature's gap to the dew point. Context only, like light (decided in #42; decision 0032).
- **Light level:** night is shaded, from the exact civil dawn and dusk, and the selected hour gives its light in words, twilight included. Light is context: crews often row before sunrise with lights, so it does not change whether an hour is within limits unless a rule set sets a hard daylight window.
- **Readout:** one line through the rows marks the selected hour, and every row shows its value and its margin to the limit at any hour. The hour is one choice shared by the day bars, the chart and the map, made by tapping or dragging on the bars or the chart, by arrows, or by keyboard. Scrolling the page never changes it.
- **River map:** under the chart, the river's own shape around the location with a small boat on it (decision 0041). Drag the boat along the river, or turn it around with the button, and the heading says how the selected hour's wind meets it there: headwind, cross-headwind, crosswind, cross-tailwind or tailwind, with the speed, gusts and direction below. No course to set. Context only, like light: it is one forecast wind for the whole map, and knows nothing of shelter, current or dams. With no wind forecast it says "Wind unknown" and draws no arrows.
- **Wind map:** stands in where no usable river shape is mapped or it couldn't be loaded. A small, muted map of the location with arrows pointing where the wind blows, and the wind in words. Calm or an unknown direction draws no arrows and says which.
- **Missing rows:** flow at a weather-only location gets a row that says so. Water temperature at a gauge without a sensor is left out, unless a limit needs it, when its row says it isn't measured.

### 4. Rule sets

Rowers often row with more than one club on the same water, and each club has its own rules and fleet. So limits are organized as **rule sets**, not one global list.

- A rule set is a named collection of limits, typically one per club (for example "Club A rules", "Club B rules") or a personal set.
- Each rule set defines its own boat classes, since fleets differ (one club may have nothing larger than a double, another may have eights). Boat classes are user-named, not a fixed list.
- Limits: max wind, max gusts, max flow, min water temperature, min air temperature, min combined air plus water temperature. Each limit applies to all boat classes in the set or to specific ones.
- A rule set can name the gauge its flow limit is measured at, since clubs tie flow limits to a specific gauge.
- Optional daylight window per rule set, only for clubs that forbid rowing outside set hours.
- Several rule sets can be attached to one location, and the main screen can show each one's status side by side (for example, within one club's limits but outside another's at the same hour).
- Copy refers to the rule set by name: "within Club A's limits," never "go" or "no go."

### 4a. Flow forecast

Where NOAA's National Water Prediction Service publishes a flow forecast for the gauge, the timeline uses forecast flow for each hour. Clubs already rely on these forecasts. Where no forecast exists, the latest observation applies to all hours, clearly labeled.

### 5. No accounts

Saved locations and thresholds are stored on the device. No authentication in the MVP.

### 6. Platform

Mobile-friendly web app, installable as a PWA. See "Platform strategy" below.

## Non-goals (MVP)

- Safe/unsafe verdicts or recommendations to row.
- Training logs or workout tracking.
- Social features.
- Native apps.
- Payments.
- Accounts and cross-device sync.
- Notifications (deferred to native; see below).

## Platform strategy

PWA notifications are unreliable, especially on iOS, and notifications are a likely key feature after the MVP. The architecture must make a native app (likely React Native via Expo) a straightforward addition:

- Business logic (data fetching, normalization, threshold evaluation) lives on the backend or in shared packages, never only in the web client.
- Clients are thin consumers of the backend API.
- Notifications, when added, are sent from the backend.

## International support

The MVP targets the US (USGS and NWS data). The design must not block other countries:

- Data sources are swappable adapters behind one internal format.
- Measurements are stored in SI units and converted for display based on user preference.
- Rule structures in `DOMAIN.md` were checked against both US and UK practice.

## Success criteria (end of spring season)

- Jason uses it before every outing instead of checking other sites.

There is no formal user testing. Jason shares it informally and doesn't plan to collect feedback.

## After the MVP (candidates)

- Notifications ("within your limits tomorrow 6 to 8 AM").
- Native mobile app.
- Shared club pages: a club publishes its rule set so members subscribe instead of entering limits by hand.
- Wind against the current.
- Lightning proximity.
- Banded or zone-based rules (see `DOMAIN.md`).
- Tide data for tidal rivers.
- Dam release and drawdown schedules, where operators publish them. Needs per-operator research first; no reliable common source is known.
- Suggest minimum flow or gauge height limits in the rule set editor, for low water.
- Additional countries (UK Environment Agency first).
- Accounts and sync.

## Open questions

- Data refresh frequency and caching strategy (sources update on different schedules).
- Handling gauges that go offline or report bad data in freezing conditions.
- Whether one location can use multiple gauges (for example, one for flow and another for water temperature). Partly answered: rule sets name their own flow gauge.
- Product name.
