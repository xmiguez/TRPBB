/**
 * Asocia paraderos de OpenStreetMap con los servicios que realmente pasan por ahí, según el
 * trazado de cada recorrido (no según un paradero GTFS vecino, que puede estar en otra calle
 * o del otro lado de la vía). Escribe `src/data/osm-stop-services.json`:
 * { "osm-id": ["30Z-I", ...] }
 *
 * Uso: node scripts/link-osm-stops.mjs [osm-id ...]
 * Sin argumentos usa los paraderos de LINKED.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { decodePolyline } from "./lib/line-codec.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "src", "data", "osm-stop-services.json");
const MAX_OFF_PATH_M = 15;

const LINKED = ["osm-2412549909"];

const read = (name) => JSON.parse(readFileSync(path.join(ROOT, "src", "data", name), "utf8"));
const osmStops = read("osm-stops.json");
const lines = read("concepcion-lines.json");

const METERS_PER_DEG = 111_320;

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
  }
  return best;
}

const ids = process.argv.length > 2 ? process.argv.slice(2) : LINKED;
const existing = (() => {
  try {
    return JSON.parse(readFileSync(OUT, "utf8"));
  } catch {
    return {};
  }
})();

const decoded = lines.flatMap((line) =>
  line.variants.map((variant) => ({ id: variant.id, points: decodePolyline(variant.path) }))
);

for (const id of ids) {
  const stop = osmStops.find((item) => item[0] === id);
  if (!stop) {
    console.warn(`Sin paradero OSM ${id}`);
    continue;
  }
  const point = { lat: stop[2], lng: stop[3] };
  existing[id] = decoded
    .filter((service) => distanceToPath(point, service.points) <= MAX_OFF_PATH_M)
    .map((service) => service.id)
    .sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
  console.log(id, stop[1], existing[id].length, "servicios");
}

writeFileSync(OUT, `${JSON.stringify(existing, null, 1)}\n`);
