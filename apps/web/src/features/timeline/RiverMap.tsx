import {
  boatHeading,
  type DisplaySystem,
  lengthOf,
  pointAlong,
  type RiverShape,
  type RowingDirection,
  riverView,
  type SavedLocation,
  type XY,
} from '@rowing/core';
import { type CSSProperties, type PointerEvent, useMemo, useRef, useState } from 'react';
import { type Gesture, nextGesture } from './hourGesture.ts';
import type { WindWords } from './meteogramModel.ts';
import {
  arrowPlaces,
  at,
  boatArrow,
  boatPlace,
  dragged,
  FRAME,
  keysRunDownriver,
  labelBox,
  labelSide,
  placeOf,
  pointAt,
  rowingWords,
  tapped,
  waterPath,
  windHere,
} from './riverMapModel.ts';

// The river's own shape with a boat to move along it, and how the hour's wind meets that boat.
// Context only, like light. One forecast wind for the whole map: it knows nothing of banks, trees
// or current, so nothing here may suggest that one spot is calmer than another.

const STEPS = 50; // arrow keys cross the boat's range in this many

interface Props {
  shape: RiverShape;
  location: Pick<SavedLocation, 'lat' | 'lon' | 'name'>;
  wind: WindWords;
  label: string; // the hour, "Today 3 PM"
  units: DisplaySystem;
}

export function RiverMap({ shape, location, wind, label, units }: Props) {
  const { lat, lon, name } = location;
  const view = useMemo(
    () => riverView(shape, { lat, lon }, FRAME.width / FRAME.height),
    [shape, lat, lon],
  );
  const water = useMemo(() => waterPath(view), [view]);
  const arrows = useMemo(() => arrowPlaces(view), [view]);
  const [moved, setMoved] = useState<number | null>(null);
  const [rowing, setRowing] = useState<RowingDirection>('upriver');

  const length = lengthOf(view.line);
  const along = moved ?? view.start;
  const boat = pointAlong(view.line, along);
  const bow = boatHeading(view.line, along, rowing);
  const boatAt = placeOf(view, boat);
  const mark = placeOf(view, view.location);
  const here = windHere(wind, bow);
  const side = labelSide(view, name, wind.toward);
  const drag = useBoatDrag(
    boat,
    (place) => pointAt(view, place),
    (to) => setMoved(dragged(view, along, to)),
    (to) => setMoved(tapped(view, shape.widthM, to) ?? along),
  );

  const forward = keysRunDownriver(view);
  const share = along / length;
  const arrow = wind.toward === null ? null : boatArrow(boatAt, wind.toward, mark);

  return (
    <figure className="river-map">
      <div className="river-head">
        <b className="river-wind">{here}</b>
        <button
          type="button"
          className="river-turn"
          onClick={() => setRowing(rowing === 'upriver' ? 'downriver' : 'upriver')}
        >
          <svg viewBox="0 0 18 18" aria-hidden="true">
            <path d="M15 7A6.5 6.5 0 0 0 3.2 6M3 2v4.3h4.3M3 11a6.5 6.5 0 0 0 11.8 1M15 16v-4.3h-4.3" />
          </svg>
          {rowingWords(shape.kind, rowing, bow)}
          <span className="visually-hidden">. Turn the boat around</span>
        </button>
        <p>
          {label}: {wind.text}
        </p>
      </div>
      <div className="river-frame" {...drag.handlers}>
        <svg
          className="river-water"
          viewBox={`0 0 ${FRAME.width} ${FRAME.height}`}
          aria-hidden="true"
        >
          <path className="river-edge" d={water} />
          <path d={water} />
        </svg>
        {wind.toward !== null &&
          arrows
            .filter((p) => apart(p, boatAt) > 70)
            .map((p) => (
              <svg
                key={`${p.left} ${p.top}`}
                className="river-arrow"
                viewBox="-14 -14 28 28"
                style={{ ...at(p), rotate: `${wind.toward}deg` }}
                aria-hidden="true"
              >
                <path d="M0 12V-12M-5-6L0-12 5-6" />
              </svg>
            ))}
        <span className="river-north" aria-hidden="true">
          N
        </span>
        <span
          className="river-label"
          data-side={side}
          style={{ ...at(mark), '--gap': `${labelBox(view, name, side).gap}px` } as CSSProperties}
        >
          {name}
        </span>
        <span className="river-mark" style={at(mark)} />
        <svg className="river-boat" viewBox="-70 -70 140 140" style={at(boatAt)} aria-hidden="true">
          {arrow && (
            <g transform={`rotate(${wind.toward})`}>
              {['river-blow river-blow-outline', 'river-blow'].map((c) => (
                <path key={c} className={c} d={`M0 ${-arrow.tail}V${-arrow.tip}m-8 9 8-9 8 9`} />
              ))}
            </g>
          )}
          <g transform={`rotate(${bow.toFixed(1)})`}>
            <path className="river-wake" d="M-4 19L-8 30M4 19L8 30" />
            <path className="river-oars river-oars-outline" d="M-12 4H12" />
            <path className="river-oars" d="M-12 4H12" />
            <path className="river-hull" d="M0-21Q5-6 4 14H-4Q-5-6 0-21Z" />
          </g>
        </svg>
        <input
          type="range"
          aria-label={`Boat on ${shape.name ?? (shape.kind === 'lake' ? 'the lake' : 'the river')}`}
          min={0}
          max={STEPS}
          value={Math.round((forward ? share : 1 - share) * STEPS)}
          aria-valuetext={`${boatPlace(view, along, shape.kind, name, units)}. ${here}`}
          onChange={(e) => {
            const to = Number(e.target.value) / STEPS;
            setMoved((forward ? to : 1 - to) * length);
          }}
        />
        <span
          className="river-handle"
          style={at(boatAt)}
          data-boat=""
          data-dragging={drag.dragging}
        />
      </div>
      <figcaption>
        {shape.name && `${shape.name}. `}Drag the boat or turn it around to see how the wind would
        meet it. One forecast wind for the whole map, not adjusted for banks or trees. Map: USGS.
      </figcaption>
    </figure>
  );
}

const apart = (a: { left: number; top: number }, b: { left: number; top: number }) =>
  Math.hypot((a.left - b.left) * FRAME.width, (a.top - b.top) * FRAME.height);

// Moving the boat with a finger or a mouse: dragged from the boat, which keeps its distance from
// the finger, or put somewhere by a tap. A finger that scrolls the page from the map does neither.
function useBoatDrag(
  boat: XY,
  toPoint: (place: { left: number; top: number }) => XY,
  onDrag: (to: XY) => void,
  onTap: (to: XY) => void,
) {
  const held = useRef<{ x: number; y: number } | null>(null);
  const press = useRef<Gesture | null>(null);
  const [dragging, setDragging] = useState(false);
  const pointer = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return toPoint({
      left: (e.clientX - box.left) / box.width,
      top: (e.clientY - box.top) / box.height,
    });
  };
  const end = () => {
    held.current = null;
    press.current = null;
    setDragging(false);
  };
  return {
    dragging,
    handlers: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        if (!e.isPrimary || e.button !== 0) return;
        if ((e.target as HTMLElement).dataset.boat === undefined) {
          press.current = { x: e.clientX, y: e.clientY, state: 'waiting' };
          return;
        }
        const p = pointer(e);
        held.current = { x: boat.x - p.x, y: boat.y - p.y };
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        if (press.current) {
          press.current.state = nextGesture(press.current, e.clientX, e.clientY);
        }
        if (!held.current) return;
        const p = pointer(e);
        onDrag({ x: p.x + held.current.x, y: p.y + held.current.y });
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        if (press.current?.state === 'waiting') onTap(pointer(e));
        end();
      },
      onPointerCancel: end, // the browser took over, to scroll
    },
  };
}
