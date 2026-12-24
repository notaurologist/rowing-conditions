import type { RiverView } from '@rowing/core';
import { describe, expect, it } from 'vitest';
import {
  arrowPlaces,
  boatArrow,
  boatPlace,
  dragged,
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

// 3,750 m by 2,440 m, so a pixel of a phone's frame is 10 m. The river is 400 m wide and runs west.
const view: RiverView = {
  width: 3750,
  height: 2440,
  water: [
    [
      [
        { x: -2000, y: -200 },
        { x: -2000, y: 200 },
        { x: 2000, y: 200 },
        { x: 2000, y: -200 },
      ],
    ],
  ],
  line: [
    { x: 1500, y: 0 },
    { x: -1500, y: 0 },
  ],
  start: 1500,
  location: { x: 0, y: 300 },
};

describe('windHere', () => {
  it('says how the wind meets the boat, from where it blows toward', () => {
    const wind = { toward: 180, text: '12 mph, from N' };
    expect(windHere(wind, 0)).toBe('Headwind here');
    expect(windHere(wind, 45)).toBe('Cross-headwind here');
    expect(windHere(wind, 90)).toBe('Crosswind here');
    expect(windHere(wind, 225)).toBe('Cross-tailwind here');
    expect(windHere(wind, 180)).toBe('Tailwind here');
  });

  it('keeps calm, a missing direction and a missing forecast apart', () => {
    const words = (text: string) => windHere({ toward: null, text }, 0);
    expect(words('calm')).toBe('Calm');
    expect(words('12 mph, direction unknown')).toBe('Wind direction unknown');
    expect(words('no forecast')).toBe('Wind unknown');
  });
});

describe('places on the frame', () => {
  it('has north up, and goes both ways', () => {
    const northEast = { x: 1875, y: 1220 };
    expect(placeOf(view, northEast)).toEqual({ left: 1, top: 0 });
    expect(pointAt(view, { left: 1, top: 0 })).toEqual(northEast);
  });

  it('draws the water in the pixels of a phone’s frame', () => {
    expect(waterPath(view)).toBe('M-12.5 142.0L-12.5 102.0L387.5 102.0L387.5 142.0Z');
  });

  it('puts small arrows on land and on water, but not across a bank', () => {
    // Banks 52 and 222 px down, and rows of arrows at 30, 91, 152 and 213.
    const bank = [
      { x: -2000, y: -1000 },
      { x: -2000, y: 700 },
      { x: 2000, y: 700 },
      { x: 2000, y: -1000 },
    ];
    const wide: RiverView = { ...view, water: [[bank]], location: { x: 0, y: 5000 } };
    const tops = new Set(arrowPlaces(wide).map((p) => p.top));
    expect([...tops]).toEqual([0.125, 0.375, 0.625]); // the last row would cross the bank
  });

  it('labels the location on its side away from the river', () => {
    const side = (x: number, y: number) => labelSide({ ...view, location: { x, y } }, 'Dock', null);
    expect([side(10, 300), side(10, -300), side(-300, 10), side(300, 10)]).toEqual([
      'above',
      'below',
      'left',
      'right',
    ]);
  });

  it('keeps the label clear of the ring around the boat', () => {
    const gap = (y: number) => labelBox({ ...view, location: { x: 0, y } }, 'Dock', 'above').gap; // 10 m to a pixel
    expect([gap(0), gap(100), gap(900)]).toEqual([28, 18, 8]);
  });

  it('moves the label where the wind’s arrow would cover it', () => {
    const north = { ...view, location: { x: 0, y: 300 } };
    expect(labelSide(north, 'Turners Falls', 0)).toBe('above'); // wind from the south, clear of it
    expect(labelSide(north, 'Turners Falls', 135)).toBe('right'); // from the northwest, over it
    expect(labelSide(north, 'Turners Falls', 225)).toBe('left'); // from the northeast
  });

  it('uses a corner when the ring or the arrow covers every side', () => {
    // The mark is 15 px from the boat, just east of north, with the wind from the northeast.
    const close = { ...view, location: { x: 13, y: 149 } };
    expect(labelSide(close, 'Turners Falls', 230)).toBe('above-left');
  });

  it('never puts the label under the boat’s ring, wherever the location and the wind are', () => {
    const under: string[] = [];
    for (let bearing = 0; bearing < 360; bearing += 15) {
      for (const px of [0, 5, 10, 20, 30, 40, 60, 80]) {
        const radians = (bearing * Math.PI) / 180;
        const location = { x: Math.sin(radians) * px * 10, y: Math.cos(radians) * px * 10 };
        for (const toward of [null, 0, 45, 90, 135, 180, 225, 270, 315]) {
          for (const name of ['Dock', 'Turners Falls', 'A long name for a boathouse']) {
            const there = { ...view, location };
            const box = labelBox(there, name, labelSide(there, name, toward));
            const dx = 187.5 - Math.max(box.x, Math.min(box.x + box.width, 187.5));
            const dy = 122 - Math.max(box.y, Math.min(box.y + box.height, 122));
            if (Math.hypot(dx, dy) < 24) under.push(`${name} ${bearing}° ${px}px ${toward}`);
          }
        }
      }
    }
    expect(under).toEqual([]);
  });
});

describe('the wind’s arrow at the boat', () => {
  const away = { left: 0.9, top: 0.9 }; // the location's mark, clear of the arrow

  it('comes from upwind, with its tip at the boat', () => {
    expect(boatArrow({ left: 0.5, top: 0.5 }, 90, away)).toEqual({ tail: -70, tip: -34 });
  });

  it('leaves the boat downwind where the frame would cut it off', () => {
    expect(boatArrow({ left: 0.1, top: 0.5 }, 90, away)).toEqual({ tail: 34, tip: 70 });
    expect(boatArrow({ left: 0.5, top: 0.1 }, 180, away)).toEqual({ tail: 34, tip: 70 });
    expect(boatArrow({ left: 0.1, top: 0.5 }, 270, away)).toEqual({ tail: -70, tip: -34 });
  });

  it('leaves the boat downwind where the mark would be under it', () => {
    const middle = { left: 0.5, top: 0.5 };
    const mark = { left: 0.5 - 45 / 375, top: 0.5 }; // 45 px west
    expect(boatArrow(middle, 90, mark)).toEqual({ tail: 34, tip: 70 });
    expect(boatArrow(middle, 270, mark)).toEqual({ tail: -70, tip: -34 });
    expect(boatArrow(middle, 0, mark)).toEqual({ tail: -70, tip: -34 }); // off to one side
  });

  it('never covers the mark with the boat at its first place, whatever the wind', () => {
    const under: string[] = [];
    const boat = { left: 0.5, top: 0.5 };
    for (let toward = 0; toward < 360; toward += 5) {
      for (let bearing = 0; bearing < 360; bearing += 5) {
        for (let px = 0; px <= 110; px += 5) {
          const r = ((bearing - toward) * Math.PI) / 180;
          const b = (bearing * Math.PI) / 180;
          const mark = {
            left: 0.5 + (Math.sin(b) * px) / 375,
            top: 0.5 - (Math.cos(b) * px) / 244,
          };
          const { tail, tip } = boatArrow(boat, toward, mark);
          const along = Math.cos(r) * px;
          const off = Math.hypot(along - Math.max(tail, Math.min(tip, along)), Math.sin(r) * px);
          if (off < 17.9) under.push(`${toward} ${bearing} ${px}`);
        }
      }
    }
    expect(under).toEqual([]);
  });
});

describe('moving the boat', () => {
  it('follows the pointer along the river', () => {
    expect(dragged(view, 1500, { x: -300, y: 900 })).toBe(1800);
    expect(dragged(view, 2900, { x: -1800, y: 0 })).toBe(3000); // held at the end
  });

  it('goes where the river is tapped, not where the land is', () => {
    expect(tapped(view, 400, { x: 1000, y: 150 })).toBe(500);
    expect(tapped(view, 400, { x: 1000, y: 900 })).toBeNull();
  });

  it('runs its value so that arrow keys move the boat as they point', () => {
    const along = (x: number, y: number) =>
      keysRunDownriver({
        ...view,
        line: [
          { x: 0, y: 0 },
          { x, y },
        ],
      });
    expect([along(-9, 5), along(9, -5), along(5, 9), along(5, -9)]).toEqual([
      false,
      true,
      true,
      false,
    ]);
  });
});

describe('words', () => {
  it('turns the boat by the river, or by compass on a lake', () => {
    expect(rowingWords('river', 'upriver', 10)).toBe('Rowing upriver');
    expect(rowingWords('river', 'downriver', 190)).toBe('Rowing downriver');
    expect(rowingWords('lake', 'upriver', 350)).toBe('Rowing north');
    expect(rowingWords('lake', 'downriver', 225)).toBe('Rowing southwest');
  });

  it('says where the boat is from the location', () => {
    const words = (
      along: number,
      kind: 'river' | 'lake' = 'river',
      units: 'us' | 'metric' = 'us',
    ) => boatPlace(view, along, kind, 'Boathouse', units);
    expect(words(1500)).toBe('Beside Boathouse');
    expect(words(1000)).toBe('0.3 miles upriver of Boathouse');
    expect(words(2300, 'river', 'metric')).toBe('0.8 km downriver of Boathouse');
    expect(words(1000, 'lake')).toBe('0.3 miles east of Boathouse');
  });
});
