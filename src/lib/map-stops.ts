import osmStops from "@/data/osm-stops.json";
import osmStopServices from "@/data/osm-stop-services.json";
import { plannerBase, type StopTuple } from "@/lib/planner-data";
import type { RouteStop } from "@/lib/types";

export type StopLine = {
  serviceId: string;
  code: string;
  direction: "I" | "R";
  headsign: string;
  color: string;
};

export type MapStop = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  lines: StopLine[];
};

const index = plannerBase;

const linesByStop = new Map<number, StopLine[]>();

for (const service of index.services) {
  const seen = new Set<number>();
  for (const stopIndex of service.stops) {
    if (seen.has(stopIndex)) continue;
    seen.add(stopIndex);
    const lines = linesByStop.get(stopIndex) ?? [];
    lines.push({
      serviceId: service.id,
      code: service.code,
      direction: service.direction,
      headsign: service.headsign,
      color: service.color,
    });
    linesByStop.set(stopIndex, lines);
  }
}

export const MAP_STOPS: MapStop[] = index.stops.map((stop, stopIndex) => ({
  id: stop[0],
  name: stop[1],
  lat: stop[2],
  lng: stop[3],
  lines: (linesByStop.get(stopIndex) ?? []).sort((a, b) =>
    a.code.localeCompare(b.code, "es", { numeric: true })
  ),
}));

/**
 * Servicios que pasan por paraderos de OSM que el GTFS no trae, según el trazado de cada
 * recorrido (scripts/link-osm-stops.mjs). Sus llegadas se calculan sobre el trazado.
 */
const OSM_SERVICES = osmStopServices as Record<string, string[]>;

const serviceLines = new Map<string, StopLine>(
  index.services.map((service) => [
    service.id,
    {
      serviceId: service.id,
      code: service.code,
      direction: service.direction,
      headsign: service.headsign,
      color: service.color,
    },
  ])
);

const mappedIds = new Set(MAP_STOPS.map((stop) => stop.id));

/** Paraderos de OpenStreetMap que el GTFS no trae y aún no están en la secuencia. */
export const OSM_STOPS: MapStop[] = (osmStops as StopTuple[])
  .filter((stop) => !mappedIds.has(stop[0]))
  .map((stop) => ({
    id: stop[0],
    name: stop[1],
    lat: stop[2],
    lng: stop[3],
    lines: (OSM_SERVICES[stop[0]] ?? [])
      .flatMap((serviceId) => serviceLines.get(serviceId) ?? [])
      .sort((a, b) => a.code.localeCompare(b.code, "es", { numeric: true })),
  }));

/** Paradero sin posición en la secuencia GTFS: sus llegadas se miden sobre el trazado. */
export function isPathStop(stopId: string) {
  return stopId in OSM_SERVICES;
}

const ALL_STOPS = [...MAP_STOPS, ...OSM_STOPS];
const stopById = new Map(ALL_STOPS.map((stop) => [stop.id, stop]));

/** ~1.1 km cells so map pans and nearby searches skip the rest of the city. */
const GRID_DEG = 0.01;

function gridKey(lat: number, lng: number) {
  return `${Math.floor(lat / GRID_DEG)}:${Math.floor(lng / GRID_DEG)}`;
}

function buildStopGrid(stops: MapStop[]) {
  const grid = new Map<string, MapStop[]>();
  for (const stop of stops) {
    const key = gridKey(stop.lat, stop.lng);
    const cell = grid.get(key);
    if (cell) cell.push(stop);
    else grid.set(key, [stop]);
  }
  return grid;
}

function queryStopGrid(
  grid: Map<string, MapStop[]>,
  south: number,
  west: number,
  north: number,
  east: number
) {
  const found: MapStop[] = [];
  const minLat = Math.floor(south / GRID_DEG);
  const maxLat = Math.floor(north / GRID_DEG);
  const minLng = Math.floor(west / GRID_DEG);
  const maxLng = Math.floor(east / GRID_DEG);
  for (let latCell = minLat; latCell <= maxLat; latCell += 1) {
    for (let lngCell = minLng; lngCell <= maxLng; lngCell += 1) {
      const cell = grid.get(`${latCell}:${lngCell}`);
      if (!cell) continue;
      for (const stop of cell) {
        if (stop.lat >= south && stop.lat <= north && stop.lng >= west && stop.lng <= east) {
          found.push(stop);
        }
      }
    }
  }
  return found;
}

function spanForMeters(lat: number, meters: number) {
  const dLat = meters / 111_320;
  const dLng = meters / (111_320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return { dLat, dLng };
}

const allStopGrid = buildStopGrid(ALL_STOPS);
const mapStopGrid = buildStopGrid(MAP_STOPS);

/** Stops (GTFS + OSM) that fall inside a map view, without scanning the whole city. */
export function stopsInBounds(south: number, west: number, north: number, east: number) {
  return queryStopGrid(allStopGrid, south, west, north, east);
}

export function findStop(stopId: string) {
  return stopById.get(stopId);
}

const serviceById = new Map(index.services.map((service) => [service.id, service]));

const stopIndexById = new Map(index.stops.map((stop, stopIndex) => [stop[0], stopIndex]));

/** Positions (in the planner's stop sequence) where `serviceId` calls at `stopId`. */
export function visitsOfStop(serviceId: string, stopId: string) {
  const service = serviceById.get(serviceId);
  const target = stopIndexById.get(stopId);
  if (!service || target === undefined) return [];
  const visits: number[] = [];
  service.stops.forEach((stopIndex, seq) => {
    if (stopIndex === target) visits.push(seq);
  });
  return visits;
}

/** Every call of a service in order (a stop passed twice appears twice), as the planner indexes them. */
export function orderedStopsOfService(serviceId: string) {
  const service = serviceById.get(serviceId);
  if (!service) return [];
  return service.stops.map((stopIndex) => MAP_STOPS[stopIndex]);
}

export function stopsForService(serviceId: string) {
  const service = serviceById.get(serviceId);
  if (!service) return [];
  const seen = new Set<number>();
  const stops: MapStop[] = [];
  for (const stopIndex of service.stops) {
    if (seen.has(stopIndex)) continue;
    seen.add(stopIndex);
    const stop = MAP_STOPS[stopIndex];
    if (stop) stops.push(stop);
  }
  return stops;
}

/** Full stop sequence of a variant, including OSM intermediates; landmarks only if the planner has none. */
export function stopsAlongVariant(variantId: string, fallback: RouteStop[] = []): RouteStop[] {
  const stops = orderedStopsOfService(variantId);
  if (stops.length === 0) return fallback;
  return stops.map((stop) => ({
    id: stop.id,
    name: stop.name,
    coordinates: { lat: stop.lat, lng: stop.lng },
  }));
}

const byCoordinate = new Map(
  MAP_STOPS.map((stop) => [`${stop.lat.toFixed(5)},${stop.lng.toFixed(5)}`, stop])
);

export function stopAt(lat: number, lng: number) {
  return byCoordinate.get(`${lat.toFixed(5)},${lng.toFixed(5)}`);
}

function metersBetween(lat1: number, lng1: number, lat2: number, lng2: number) {
  const earth = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(h));
}

export type NearbyStop = { stop: MapStop; meters: number };

/** Stops with at least one service around a point, closest first. */
export function nearbyStops(lat: number, lng: number, limit = 6, maxMeters = 600): NearbyStop[] {
  const { dLat, dLng } = spanForMeters(lat, maxMeters);
  const found: NearbyStop[] = [];
  for (const stop of queryStopGrid(allStopGrid, lat - dLat, lng - dLng, lat + dLat, lng + dLng)) {
    if (stop.lines.length === 0) continue;
    const meters = metersBetween(lat, lng, stop.lat, stop.lng);
    if (meters <= maxMeters) found.push({ stop, meters: Math.round(meters) });
  }
  return found.sort((a, b) => a.meters - b.meters).slice(0, limit);
}

export function nearestStop(lat: number, lng: number, maxMeters = 80) {
  const { dLat, dLng } = spanForMeters(lat, maxMeters);
  let best: MapStop | undefined;
  let bestDistance = maxMeters;
  for (const stop of queryStopGrid(mapStopGrid, lat - dLat, lng - dLng, lat + dLat, lng + dLng)) {
    const distance = metersBetween(lat, lng, stop.lat, stop.lng);
    if (distance <= bestDistance) {
      best = stop;
      bestDistance = distance;
    }
  }
  return best;
}
