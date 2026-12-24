import { z } from 'zod';

/** [longitude, latitude], as in GeoJSON. */
export const LonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);
export type LonLat = z.infer<typeof LonLat>;

/**
 * The water around a saved location, and a line along it for a boat to follow. The line comes from
 * a map, so it says nothing about depth, current, dams or where rowing is allowed.
 */
export const RiverShape = z.object({
  kind: z.enum(['river', 'lake']), // what the source calls the water at the location
  name: z.string().nullable(), // the river's official name; null when the source gives none
  widthM: z.number().positive(), // typical width along the line, in meters
  water: z.array(z.array(z.array(LonLat))), // polygons of rings; a ring inside another is an island
  line: z.array(LonLat).min(2), // runs downstream, and stays on the water
});
export type RiverShape = z.infer<typeof RiverShape>;
