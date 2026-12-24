import { boundingBox } from '@rowing/core';

// USGS 3D Hydrography Program (3DHP), the replacement for the retired National Hydrography
// Dataset. An ArcGIS feature service. See docs/DATA_SOURCES.md.
export const THREEDHP_BASE_URL =
  'https://3dhp.nationalmap.gov/arcgis/rest/services/usgs_3dhp_all/FeatureServer';

const LAYERS = { flowlines: 50, waterbodies: 60 } as const;

// Feature types, from the service's own labels.
export const WATERBODY_CONNECTOR = 5; // a flowline running through a mapped area of water
export const WATERBODY_TYPES = { river: 1, canal: 2, lake: 3, oceanOrGreatLake: 4 } as const;

// Everything in a box around the point that crosses it, whole: a long river's outline comes back
// for all of its length, so the response can reach a few hundred KB.
function queryUrl(
  layer: number,
  at: { lat: number; lon: number },
  radiusKm: number,
  where: string,
  outFields: string[],
): string {
  const params = new URLSearchParams({
    where,
    geometry: boundingBox(at.lat, at.lon, radiusKm)
      .map((v) => v.toFixed(5))
      .join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: outFields.join(','),
    outSR: '4326',
    geometryPrecision: '5', // about 1 m
    maxAllowableOffset: '0.00002', // drops points that move the shape by less than about 2 m
    f: 'json',
  });
  return `${THREEDHP_BASE_URL}/${layer}/query?${params}`;
}

export const flowlinesUrl = (at: { lat: number; lon: number }, radiusKm: number) =>
  queryUrl(LAYERS.flowlines, at, radiusKm, `featuretype=${WATERBODY_CONNECTOR}`, [
    'id3dhp',
    'gnisidlabel',
    'levelpath',
    'hydrosequence',
    'flowdirection',
    'waterbodyid3dhp',
  ]);

export const waterbodiesUrl = (at: { lat: number; lon: number }, radiusKm: number) =>
  queryUrl(LAYERS.waterbodies, at, radiusKm, '1=1', ['id3dhp', 'featuretype', 'gnisidlabel']);
