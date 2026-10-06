/**
 * Descarga los paraderos de OpenStreetMap del área del GTFS y guarda los que el GTFS no cubre
 * en `src/data/osm-stops.json` como [id, nombre, lat, lng].
 * Uso: node scripts/import-osm-stops.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const PLANNER = JSON.parse(
  readFileSync(path.join(ROOT, "src", "data", "planner-index.json"), "utf8")
);
const OUT = path.join(ROOT, "src", "data", "osm-stops.json");
const COVERED_METERS = 30;
const HOSTS = [
  "https://overpass-api.de",
  "https://overpass.openstreetmap.fr",
  "https://maps.mail.ru/osm/tools/overpass",
];

const lats = PLANNER.stops.map((stop) => stop[2]);
const lngs = PLANNER.stops.map((stop) => stop[3]);
const pad = 0.01;
const bbox = [
  Math.min(...lats) - pad,
  Math.min(...lngs) - pad,
  Math.max(...lats) + pad,
  Math.max(...lngs) + pad,
].join(",");

const query = `[out:json][timeout:120];(node["highway"="bus_stop"](${bbox});node["public_transport"="platform"]["bus"="yes"](${bbox}););out body;`;

async function fetchElements() {
  for (const host of HOSTS) {
    try {
      const response = await fetch(`${host}/api/interpreter`, {
        method: "POST",
        body: `data=${encodeURIComponent(query)}`,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          accept: "*/*",
          "user-agent": "trpbb-osm-stops/1.0",
        },
        signal: AbortSignal.timeout(150000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = await response.json();
      return json.elements ?? [];
    } catch (error) {
      console.warn(`${host}: ${error.message}`);
    }
  }
  throw new Error("Ningún servidor Overpass respondió");
}

function meters(lat1, lng1, lat2, lng2) {
  const dLat = (lat2 - lat1) * 111320;
  const dLng = (lng2 - lng1) * 111320 * Math.cos((lat1 * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

const CELL = 0.001;
const grid = new Map();
const cellKey = (lat, lng) => `${Math.floor(lat / CELL)},${Math.floor(lng / CELL)}`;
for (const stop of PLANNER.stops) {
  const key = cellKey(stop[2], stop[3]);
  const bucket = grid.get(key) ?? [];
  bucket.push(stop);
  grid.set(key, bucket);
}

function covered(lat, lng) {
  const row = Math.floor(lat / CELL);
  const col = Math.floor(lng / CELL);
  for (let dr = -1; dr <= 1; dr += 1) {
    for (let dc = -1; dc <= 1; dc += 1) {
      for (const stop of grid.get(`${row + dr},${col + dc}`) ?? []) {
        if (meters(lat, lng, stop[2], stop[3]) <= COVERED_METERS) return true;
      }
    }
  }
  return false;
}

const elements = (await fetchElements()).filter(
  (element) => element.type === "node" && element.lat && element.lon
);
const missing = elements
  .filter((element) => !covered(element.lat, element.lon))
  .map((element) => [
    `osm-${element.id}`,
    (element.tags?.name ?? element.tags?.ref ?? "Paradero").trim(),
    Math.round(element.lat * 1e5) / 1e5,
    Math.round(element.lon * 1e5) / 1e5,
  ]);

writeFileSync(OUT, `${JSON.stringify(missing)}\n`);
console.log(JSON.stringify({ osm: elements.length, gtfs: PLANNER.stops.length, added: missing.length }));
