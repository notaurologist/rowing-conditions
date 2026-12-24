import type {
  Alert,
  ForecastPoint,
  Gauge,
  LonLat,
  Metric,
  NearbyGauge,
  Place,
  Reading,
  SourceId,
} from '@rowing/core';
import type { SourceResult } from './http.ts';

// A source of observed river data (USGS in the US). Methods never throw.
export interface FlowSource {
  id: SourceId;
  findNearby(lat: number, lon: number, radiusKm: number): Promise<SourceResult<NearbyGauge[]>>;
  getGauge(gaugeId: string): Promise<SourceResult<Gauge | null>>;
  getLatest(gaugeId: string): Promise<SourceResult<Reading[]>>;
  getHistory(
    gaugeId: string,
    metric: Metric,
    from: string,
    to: string,
  ): Promise<SourceResult<Reading[]>>;
}

export interface StageFlow {
  observed: Reading[]; // flow and gauge height, oldest first
  forecast: ForecastPoint[]; // hourly, interpolated between forecast steps; [] when none
  issuedAt: string | null; // null when the gauge has no forecast
}

// A source of river flow forecasts (NWPS in the US). Methods never throw.
export interface FlowForecastSource {
  id: SourceId;
  findNearby(lat: number, lon: number, radiusKm: number): Promise<SourceResult<NearbyGauge[]>>;
  // identifier: an NWS location ID, or a bare USGS site number to find a USGS gauge's forecast point.
  getGauge(identifier: string): Promise<SourceResult<Gauge | null>>;
  getStageFlow(lid: string): Promise<SourceResult<StageFlow>>;
}

export interface WeatherPoint {
  gridId: string;
  gridX: number;
  gridY: number;
  timeZone: string; // IANA, e.g. America/New_York
  place?: string; // nearest named place, e.g. "Turners Falls, MA"
}

export interface CurrentWeather {
  // 'station': the nearest fresh station observation. 'forecast': the forecast's current hour.
  basis: 'station' | 'forecast';
  station?: { id: string; name: string; distanceKm: number };
  readings: Reading[];
}

// A source of weather forecasts, observations, and alerts (NWS in the US). Methods never throw.
export interface WeatherSource {
  id: SourceId;
  getPoint(lat: number, lon: number): Promise<SourceResult<WeatherPoint>>;
  getHourlyForecast(
    lat: number,
    lon: number,
    hours: number,
  ): Promise<SourceResult<ForecastPoint[]>>;
  getCurrent(lat: number, lon: number): Promise<SourceResult<CurrentWeather>>;
  getAlerts(lat: number, lon: number): Promise<SourceResult<Alert[]>>;
}

// Finds places by name, for picking a location (Nominatim). Methods never throw.
export interface Geocoder {
  search(query: string): Promise<SourceResult<Place[]>>;
}

export interface MappedWater {
  // Lines through mapped water, each drawn downstream. Those of one river share `river`, and
  // `order` falls going downstream.
  flowlines: {
    river: number;
    order: number;
    name: string | null; // the official name, when it has one
    waterId: string | null; // the area of water it runs through
    points: LonLat[];
  }[];
  // Areas of water. A ring inside another is an island.
  waters: { id: string; kind: 'river' | 'lake'; name: string | null; rings: LonLat[][] }[];
}

// A source of the shapes of rivers and lakes (USGS 3DHP in the US). Methods never throw.
export interface RiverMapSource {
  getWater(lat: number, lon: number, radiusKm: number): Promise<SourceResult<MappedWater>>;
}
