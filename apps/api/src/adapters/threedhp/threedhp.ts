import { consoleLogger, type FetchFn, fetchJson, type Logger, type SourceResult } from '../http.ts';
import type { MappedWater, RiverMapSource } from '../types.ts';
import { flowlinesUrl, WATERBODY_TYPES, waterbodiesUrl } from './requests.ts';
import { Flowlines, Waterbodies } from './schemas.ts';

export interface ThreeDhpAdapterOptions {
  fetch?: FetchFn;
  timeoutMs?: number;
  logger?: Logger;
}

const DOWNSTREAM = 1;

export function createThreeDhpAdapter(options: ThreeDhpAdapterOptions = {}): RiverMapSource {
  const logger = options.logger ?? consoleLogger;
  const request = {
    source: '3dhp' as const,
    fetch: options.fetch ?? globalThis.fetch,
    logger,
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  };

  return {
    async getWater(lat, lon, radiusKm): Promise<SourceResult<MappedWater>> {
      const at = { lat, lon };
      const [lines, bodies] = await Promise.all([
        fetchJson(flowlinesUrl(at, radiusKm), Flowlines, request),
        fetchJson(waterbodiesUrl(at, radiusKm), Waterbodies, request),
      ]);
      if (!lines.ok) return lines;
      if (!bodies.ok) return bodies;
      if (lines.data.exceededTransferLimit || bodies.data.exceededTransferLimit) {
        logger.warn('3dhp: more features than one answer holds; some water may be missing');
      }
      return {
        ok: true,
        data: {
          // Without its order in the network and a known direction, a line can't tell a boat which
          // way is upriver, so it is left out.
          flowlines: lines.data.features.flatMap(({ attributes: a, geometry }) =>
            a.levelpath === null || a.hydrosequence === null || a.flowdirection !== DOWNSTREAM
              ? []
              : (geometry?.paths ?? []).map((points) => ({
                  river: a.levelpath as number,
                  order: a.hydrosequence as number,
                  name: a.gnisidlabel || null,
                  waterId: a.waterbodyid3dhp || null,
                  points,
                })),
          ),
          waters: bodies.data.features.flatMap(({ attributes: a, geometry }) =>
            geometry
              ? [
                  {
                    id: a.id3dhp,
                    kind:
                      a.featuretype === WATERBODY_TYPES.river ||
                      a.featuretype === WATERBODY_TYPES.canal
                        ? ('river' as const)
                        : ('lake' as const),
                    name: a.gnisidlabel || null,
                    rings: geometry.rings,
                  },
                ]
              : [],
          ),
        },
      };
    },
  };
}
