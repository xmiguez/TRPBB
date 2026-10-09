/**
 * Asocia paraderos de OpenStreetMap con los servicios que realmente pasan por ahí, según el
 * trazado de cada recorrido (no según un paradero GTFS vecino, que puede estar en otra calle
 * o del otro lado de la vía). Escribe `src/data/osm-stop-services.json`:
 * { "osm-id": ["30Z-I", ...] }
 *
 * Uso: node scripts/link-osm-stops.mjs [osm-id ...]
 * Sin argumentos recorre todos los paraderos OSM.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { decodePolyline } from "./lib/line-codec.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "src", "data", "osm-stop-services.json");
const MAX_OFF_PATH_M = 15;
const CELL = 0.0002;

const read = (name) => JSON.parse(readFileSync(path.join(ROOT, "src", "data", name), "utf8"));
const osmStops = read("osm-stops.json");
const lines = read("concepcion-lines.json");

const METERS_PER_DEG = 111_320;

function cellKey(lat, lng) {
  return `${Math.floor(lat / CELL)}:${Math.floor(lng / CELL)}`;
}

function distanceToPath(point, points) {
  const cosLat = Math.cos((point.lat * Math.PI) / 180);
  let best = Infinity;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    const px = (point.lng - a.lng) * cosLat;
    const py = point.lat - a.lat;
    const vx = (b.lng - a.lng) * cosLat;
    const vy = b.lat - a.lat;
    const span = vx * vx + vy * vy;
    const t = span === 0 ? 0 : Math.max(0, Math.min(1, (px * vx + py * vy) / span));
    best = Math.min(best, Math.hypot(px - t * vx, py - t * vy) * METERS_PER_DEG);
    if (best <= MAX_OFF_PATH_M) return best;
  }
  return best;
}

const ids = process.argv.length > 2 ? new Set(process.argv.slice(2)) : null;
const existing = ids
  ? (() => {
      try {
        return JSON.parse(readFileSync(OUT, "utf8"));
      } catch {
        return {};
      }
    })()
  : {};

const decoded = lines.flatMap((line) =>
  line.variants.map((variant) => ({ id: variant.id, points: decodePolyline(variant.path) }))
);

const grid = new Map();
const addCell = (service, lat, lng) => {
  const key = cellKey(lat, lng);
  const cell = grid.get(key);
  if (cell) cell.add(service);
  else grid.set(key, new Set([service]));
};
for (const service of decoded) {
  for (let i = 0; i < service.points.length; i += 1) {
    const point = service.points[i];
    addCell(service, point.lat, point.lng);
    const next = service.points[i + 1];
    if (!next) continue;
    const steps = Math.max(
      1,
      Math.ceil(Math.hypot(next.lat - point.lat, next.lng - point.lng) / CELL)
    );
    for (let step = 1; step < steps; step += 1) {
      const t = step / steps;
      addCell(service, point.lat + (next.lat - point.lat) * t, point.lng + (next.lng - point.lng) * t);
    }
  }
}

const reach = Math.max(1, Math.ceil(MAX_OFF_PATH_M / (CELL * METERS_PER_DEG)));
let linked = 0;
for (const stop of osmStops) {
  const id = stop[0];
  if (ids && !ids.has(id)) continue;
  const point = { lat: stop[2], lng: stop[3] };
  const row = Math.floor(point.lat / CELL);
  const col = Math.floor(point.lng / CELL);
  const candidates = new Set();
  for (let dr = -reach; dr <= reach; dr += 1) {
    for (let dc = -reach; dc <= reach; dc += 1) {
      for (const service of grid.get(`${row + dr}:${col + dc}`) ?? []) candidates.add(service);
    }
  }
  const services = [...candidates]
    .filter((service) => distanceToPath(point, service.points) <= MAX_OFF_PATH_M)
    .map((service) => service.id)
    .sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
  existing[id] = services;
  if (services.length > 0) linked += 1;
}

const ordered = Object.fromEntries(
  Object.entries(existing).sort(([a], [b]) => a.localeCompare(b, "es", { numeric: true }))
);
writeFileSync(OUT, `${JSON.stringify(ordered)}\n`);
console.log(JSON.stringify({ stops: Object.keys(ordered).length, withServices: linked }));
