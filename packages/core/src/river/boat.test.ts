import { describe, expect, it } from 'vitest';
import { boatHeading, type WindOnBoat, windAngle, windOnBoat } from './boat.ts';
import { toPlane, type XY } from './plane.ts';

describe('windAngle', () => {
  it.each([
    [0, 0, 0],
    [0, 180, 180],
    [0, 270, 90],
    [350, 10, 20], // across north, both ways
    [10, 350, 20],
    [1, 181, 180],
    [359, 180, 179],
    [90, 90 + 360, 0], // a source can say 360 for north
    [0, 360, 0],
  ])('bow at %d°, wind from %d°: %d°', (bow, from, expected) => {
    expect(windAngle(bow, from)).toBe(expected);
  });

  it('is 0 to 180, the same from either side, and turns with the boat', () => {
    for (let bow = 0; bow < 360; bow += 7) {
      for (let off = 0; off <= 180; off += 5) {
        expect(windAngle(bow, bow + off)).toBeCloseTo(off, 9);
        expect(windAngle(bow, bow - off)).toBeCloseTo(off, 9);
      }
    }
  });
});

describe('windOnBoat', () => {
  const expected = (off: number): WindOnBoat => {
    if (off <= 30) return 'headwind';
    if (off <= 60) return 'crossHeadwind';
    if (off <= 120) return 'crosswind';
    if (off <= 150) return 'crossTailwind';
    return 'tailwind';
  };

  it.each([
    [30, 'headwind'],
    [31, 'crossHeadwind'],
    [60, 'crossHeadwind'],
    [61, 'crosswind'],
    [120, 'crosswind'],
    [121, 'crossTailwind'],
    [150, 'crossTailwind'],
    [151, 'tailwind'],
    [180, 'tailwind'],
  ] as const)('%d° off the bow is a %s, on either side', (off, word) => {
    expect(windOnBoat(0, off)).toBe(word);
    expect(windOnBoat(0, 360 - off)).toBe(word);
  });

  it('names every whole degree for every bow, past 360 too', () => {
    for (let bow = 0; bow < 360; bow++) {
      for (let off = 0; off <= 180; off++) {
        expect(windOnBoat(bow, (bow + off) % 360)).toBe(expected(off));
        expect(windOnBoat(bow, (bow - off + 360) % 360)).toBe(expected(off));
      }
    }
  });

  it('turning the boat around swaps headwind and tailwind, and keeps a crosswind', () => {
    const turned = { headwind: 'tailwind', crossHeadwind: 'crossTailwind', crosswind: 'crosswind' };
    for (const [from, word] of [
      [10, 'headwind'],
      [45, 'crossHeadwind'],
      [90, 'crosswind'],
    ] as const) {
      expect(windOnBoat(0, from)).toBe(word);
      expect(windOnBoat(180, from)).toBe(turned[word]);
    }
  });
});

describe('boatHeading', () => {
  // Downstream: 1 km north, then 1 km east.
  const river: XY[] = [
    { x: 0, y: 0 },
    { x: 0, y: 1000 },
    { x: 1000, y: 1000 },
  ];

  it('points down the line, or back up it', () => {
    expect(boatHeading(river, 300, 'downriver')).toBeCloseTo(0, 9);
    expect(boatHeading(river, 300, 'upriver')).toBeCloseTo(180, 9);
    expect(boatHeading(river, 1700, 'downriver')).toBeCloseTo(90, 9);
    expect(boatHeading(river, 1700, 'upriver')).toBeCloseTo(270, 9);
  });

  it('turns through a bend', () => {
    expect(boatHeading(river, 1000, 'downriver')).toBeCloseTo(45, 9);
    expect(boatHeading(river, 1000, 'upriver')).toBeCloseTo(225, 9);
  });

  it('works at both ends of the line', () => {
    expect(boatHeading(river, 0, 'downriver')).toBeCloseTo(0, 9);
    expect(boatHeading(river, 2000, 'upriver')).toBeCloseTo(270, 9);
    expect(boatHeading(river, 9999, 'upriver')).toBeCloseTo(270, 9);
  });

  it('gives true bearings for a river in degrees', () => {
    // From (60° N, 10° E) the end is as far east as north, though it is twice as many degrees.
    const line = (
      [
        [10, 60],
        [10.02, 60.01],
      ] as [number, number][]
    ).map(toPlane({ lat: 60, lon: 10 }));
    expect(boatHeading(line, 500, 'downriver')).toBeCloseTo(45, 1);
    expect(windOnBoat(boatHeading(line, 500, 'downriver'), 45)).toBe('headwind');
    expect(windOnBoat(boatHeading(line, 500, 'upriver'), 45)).toBe('tailwind');
  });

  it('ignores a wiggle shorter than a few boat lengths', () => {
    const wiggly = Array.from({ length: 101 }, (_, i) => ({ x: i % 2 ? 4 : 0, y: i * 10 }));
    for (let along = 100; along < 900; along += 9) {
      const off = windAngle(boatHeading(wiggly, along, 'downriver'), 0);
      expect(off).toBeLessThan(5);
    }
  });
});
