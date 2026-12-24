import { LonLat } from '@rowing/core';
import { z } from 'zod';

// A failed query answers HTTP 200 with { error }, which has no `features`, so it fails to parse and
// is reported like any other unexpected response.

const answer = <T extends z.ZodType>(feature: T) =>
  z.object({ features: z.array(feature), exceededTransferLimit: z.boolean().optional() });

export const Flowlines = answer(
  z.object({
    attributes: z.object({
      id3dhp: z.string(),
      gnisidlabel: z.string().nullable(),
      levelpath: z.number().nullable(), // null in most newly surveyed areas so far
      hydrosequence: z.number().nullable(),
      flowdirection: z.number().nullable(), // 1: drawn downstream
      waterbodyid3dhp: z.string().nullable(),
    }),
    geometry: z.object({ paths: z.array(z.array(LonLat)) }).optional(),
  }),
);

export const Waterbodies = answer(
  z.object({
    attributes: z.object({
      id3dhp: z.string(),
      featuretype: z.number(),
      gnisidlabel: z.string().nullable(),
    }),
    geometry: z.object({ rings: z.array(z.array(LonLat)) }).optional(),
  }),
);
