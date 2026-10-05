/**
 * Genera src/data/biotren-lines.json (Línea 1 y 2 del Biotren) desde OpenStreetMap.
 * Las estaciones se ubican por nombre (operador EFE Sur) y el trazado sigue la vía
 * férrea: camino más corto entre estaciones consecutivas.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { corridorPath } from "./lib/corridor.mjs";
import { packLines } from "./lib/line-codec.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.join(ROOT, "src", "data", "biotren-lines.json");
const ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const BBOX = "-37.12,-73.25,-36.65,-72.85";

const LINE_1 = [
  ["Mercado de Talcahuano", ["mercado"]],
  ["El Arenal", ["el arenal"]],
  ["Hospital Las Higueras", ["higueras"]],
  ["Los Cóndores", ["condores"]],
  ["UTFSM", ["federico santa maria"]],
  ["Lorenzo Arenas", ["lorenzo arenas"]],
  ["Concepción", ["concepcion"]],
  ["Chiguayante", ["chiguayante"]],
  ["Pedro Medina", ["pedro medina"]],
  ["Manquimávida", ["manquimavida"]],
  ["La Leonera", ["leonera"]],
  ["Hualqui", ["hualqui"]],
];

const LINE_2 = [
  ["Concepción", ["concepcion"]],
  ["Juan Pablo II", ["juan pablo"]],
  ["Diagonal Bío-Bío", ["diagonal"]],
  ["Alborada", ["alborada"]],
  ["Costa Mar", ["costa mar"]],
  ["El Parque", ["el parque"]],
  ["Lomas Coloradas", ["lomas coloradas"]],
  ["Cardenal Raúl Silva Henríquez", ["silva henriquez"]],
  ["Hito Galvarino", ["hito galvarino"]],
  ["Los Canelos", ["canelos"]],
  ["Huinca", ["huinca"]],
  ["Cristo Redentor", ["cristo redentor"]],
  ["Laguna Quiñenco", ["quinenco"]],
  ["Intermodal Coronel", ["coronel"]],
];

const SCHEDULE = "Lun–Vie 05:30–22:30 · Sáb 06:30–22:00 · Dom 08:30–22:00";

function fold(value) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

async function overpass(query) {
  let lastError;
  for (const endpoint of ENDPOINTS) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Accept: "application/json",
          "User-Agent": "TRPBB/0.1 (planificador Gran Concepcion)",
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) throw new Error(`${endpoint} ${response.status}`);
      return await response.json();
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

function meters(a, b) {
  const earth = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(h));
}

const stationData = await overpass(`[out:json][timeout:60];
node["railway"="station"]["operator"~"EFE",i](${BBOX});
out body;`);

const stations = stationData.elements
  .filter((item) => item.tags?.name && item.lat != null)
  .map((item) => ({ name: item.tags.name, key: fold(item.tags.name), lat: item.lat, lng: item.lon }));

function resolve(list) {
  return list.map(([label, patterns]) => {
    const station = stations.find((item) => patterns.some((pattern) => item.key.includes(pattern)));
    if (!station) throw new Error(`Sin estación para ${label}`);
    return { label, lat: station.lat, lng: station.lng };
  });
}

const line1 = resolve(LINE_1);
const line2 = resolve(LINE_2);

const railData = await overpass(`[out:json][timeout:90];
way["railway"="rail"]["service"!~"."](${BBOX});
out geom;`);

const keyOf = (point) => `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
const graph = new Map();
const coords = new Map();
function link(a, b) {
  const ka = keyOf(a);
  const kb = keyOf(b);
  coords.set(ka, a);
  coords.set(kb, b);
  const weight = meters(a, b);
  if (!graph.has(ka)) graph.set(ka, []);
  if (!graph.has(kb)) graph.set(kb, []);
  graph.get(ka).push([kb, weight]);
  graph.get(kb).push([ka, weight]);
}
for (const way of railData.elements) {
  const geometry = (way.geometry ?? []).map((point) => ({ lat: point.lat, lng: point.lon }));
  for (let index = 1; index < geometry.length; index += 1) link(geometry[index - 1], geometry[index]);
}

const graphNodes = [...coords.values()];
function nearestNode(point) {
  let best = null;
  for (const node of graphNodes) {
    const distance = meters(point, node);
    if (!best || distance < best.distance) best = { key: keyOf(node), distance };
  }
  return best;
}

function shortest(fromKey, toKey) {
  const dist = new Map([[fromKey, 0]]);
  const prev = new Map();
  const queue = [[0, fromKey]];
  while (queue.length > 0) {
    queue.sort((a, b) => a[0] - b[0]);
    const [cost, key] = queue.shift();
    if (key === toKey) break;
    if (cost > (dist.get(key) ?? Infinity)) continue;
    for (const [next, weight] of graph.get(key) ?? []) {
      const total = cost + weight;
      if (total < (dist.get(next) ?? Infinity)) {
        dist.set(next, total);
        prev.set(next, key);
        queue.push([total, next]);
      }
    }
  }
  if (!dist.has(toKey)) return null;
  const route = [];
  for (let key = toKey; key; key = prev.get(key)) {
    route.push(coords.get(key));
    if (key === fromKey) break;
  }
  return route.reverse();
}

function pathThrough(stationsList) {
  const path = [];
  for (let index = 1; index < stationsList.length; index += 1) {
    const from = stationsList[index - 1];
    const to = stationsList[index];
    const a = nearestNode(from);
    const b = nearestNode(to);
    const leg = a && b && a.distance < 200 && b.distance < 200 ? shortest(a.key, b.key) : null;
    const points = leg ?? [from, to];    if (!leg) console.warn(`Sin vía entre ${from.label} y ${to.label}: línea recta`);
    if (path.length === 0) path.push({ lat: from.lat, lng: from.lng });
    for (const point of points) path.push({ lat: point.lat, lng: point.lng });
    path.push({ lat: to.lat, lng: to.lng });
  }
  return path;
}

function round(value) {
  return Math.round(value * 1e5) / 1e5;
}

function simplify(points) {
  const out = [];
  for (const point of points) {
    const lat = round(point.lat);
    const lng = round(point.lng);
    const last = out.at(-1);
    if (last && last.lat === lat && last.lng === lng) continue;
    out.push({ lat, lng });
  }
  return out;
}

function buildLine({ id, code, color, name, stationList }) {
  const reverse = [...stationList].reverse();
  const forwardPath = corridorPath(stationList, simplify(pathThrough(stationList)));
  const variants = [
    { direction: "I", list: stationList, path: forwardPath },
    { direction: "R", list: reverse, path: [...forwardPath].reverse() },
  ].map(({ direction, list, path: route }) => {
    const first = list[0].label;
    const last = list.at(-1).label;
    return {
      id: `${code}-${direction}`,
      code: `${code} ${direction === "I" ? "Ida" : "Vuelta"}`,
      name: `${direction === "I" ? "Ida" : "Vuelta"} hacia ${last}`,
      origin: first,
      destination: last,
      schedule: SCHEDULE,
      path: route,
      landmarks: list.map((station, index) => ({
        id: `${code}-${direction}-${index}`,
        name: `Estación ${station.label}`,
        coordinates: { lat: round(station.lat), lng: round(station.lng) },
      })),
    };
  });
  return { id, code, name, operator: "EFE Sur", color, mode: "train", variants };
}

const lines = [
  buildLine({
    id: "line-L1",
    code: "L1",
    color: "#0B6FB8",
    name: "Mercado Talcahuano – Hualqui",
    stationList: line1,
  }),
  buildLine({
    id: "line-L2",
    code: "L2",
    color: "#E07A10",
    name: "Concepción – Coronel",
    stationList: line2,
  }),
];

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(packLines(lines, 4))}\n`);
console.log(
  JSON.stringify(
    lines.map((line) => ({
      id: line.id,
      stations: line.variants[0].landmarks.length,
      pathPoints: line.variants[0].path.length,
    }))
  )
);
