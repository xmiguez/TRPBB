/**
 * Convierte el GTFS de Red Regional (zona Gran Concepción) al formato de la app.
 * Fuente: https://phone.dtpr.transapp.cl — zona public_id f083f24e-7fee-4fdc-9520-dbbdae877f07
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packLines } from "./lib/line-codec.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const GTFS = path.join(ROOT, "data", "gtfs-concepcion");
const OUT = path.join(ROOT, "src", "data", "concepcion-lines.json");
const PLANNER_OUT = path.join(ROOT, "src", "data", "planner-index.json");
const OPERATORS = JSON.parse(
  readFileSync(path.join(ROOT, "src", "data", "line-operators.json"), "utf8")
);

function operatorForLine(code) {
  const upper = code.trim().toUpperCase();
  if (upper.startsWith("B")) return OPERATORS.B ?? "Red Regional";
  const digits = upper.match(/^\d+/)?.[0] ?? "";
  for (let length = digits.length; length >= 2; length -= 1) {
    const name = OPERATORS[digits.slice(0, length)];
    if (name) return name;
  }
  return "Red Regional";
}

const DAY_LABEL = { L: "Lun–Vie", S: "Sáb", D: "Dom" };
const DAY_ORDER = ["L", "S", "D"];
const SNAP_METERS = 35;
const SNAP_FALLBACK_METERS = 80;

function readCsv(file) {
  const text = readFileSync(path.join(GTFS, file), "utf8").replace(/^\uFEFF/, "");
  const [headerLine, ...rows] = text.split(/\r?\n/).filter((line) => line.length > 0);
  const headers = headerLine.split(";");
  return rows.map((row) => {
    const cells = row.split(";");
    const record = {};
    headers.forEach((header, index) => {
      record[header] = cells[index] ?? "";
    });
    return record;
  });
}

function formatClock(value) {
  const [hours = "00", minutes = "00"] = value.split(":");
  return `${hours}:${minutes}`;
}

function formatSchedule(value) {
  const [start, end] = value.split("-");
  if (!start || !end) return value;
  return `${formatClock(start)}–${formatClock(end)}`;
}

function decimate(points, max) {
  if (points.length <= max) return points;
  const step = (points.length - 1) / (max - 1);
  const sampled = [];
  for (let index = 0; index < max; index += 1) {
    sampled.push(points[Math.round(index * step)]);
  }
  sampled[sampled.length - 1] = points[points.length - 1];
  return sampled;
}

function roundCoord(value) {
  return Math.round(value * 1e5) / 1e5;
}

const stops = new Map();
for (const stop of readCsv("stop.csv")) {
  const lat = Number(stop.stop_lat);
  const lng = Number(stop.stop_lon);
  if (!stop.stop_id || Number.isNaN(lat) || Number.isNaN(lng)) continue;
  stops.set(stop.stop_id, {
    name: stop.name.trim(),
    lat,
    lng,
  });
}

const shapes = new Map();
for (const point of readCsv("shape.csv")) {
  const lat = Number(point.latitude);
  const lng = Number(point.longitude);
  const sequence = Number(point.sequence);
  if (!point.id || Number.isNaN(lat) || Number.isNaN(lng)) continue;
  const list = shapes.get(point.id) ?? [];
  list.push({ sequence, lat, lng });
  shapes.set(point.id, list);
}

const services = new Map();
for (const row of readCsv("route.csv")) {
  const code = row.route_name?.trim();
  const direction = row.direction?.trim();
  if (!code || (direction !== "I" && direction !== "R")) continue;

  const key = `${code}|${direction}`;
  const current = services.get(key) ?? {
    code,
    direction,
    color: row.color || "#334155",
    headsign: row.headsign?.trim() || code,
    shapeId: row.shape_id,
    stops: (row.stops || "").split("|").filter(Boolean),
    schedules: {},
  };

  if (row.day_type && row.schedule) {
    current.schedules[row.day_type] = formatSchedule(row.schedule);
  }
  if (row.day_type === "L") {
    current.headsign = row.headsign?.trim() || current.headsign;
    current.shapeId = row.shape_id || current.shapeId;
    current.color = row.color || current.color;
    current.stops = (row.stops || "").split("|").filter(Boolean);
  }
  services.set(key, current);
}

function meters(a, b) {
  const earth = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) *
      Math.cos((b.lat * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(h));
}

function projectSegment(point, start, end) {
  const vx = end.lng - start.lng;
  const vy = end.lat - start.lat;
  const span = vx * vx + vy * vy;
  const t =
    span === 0
      ? 0
      : Math.max(0, Math.min(1, ((point.lng - start.lng) * vx + (point.lat - start.lat) * vy) / span));
  const lat = start.lat + t * vy;
  const lng = start.lng + t * vx;
  return { t, lat, lng, dist: meters(point, { lat, lng }) };
}

function buildPath(service) {
  const stopPoints = service.stops.flatMap((stopId) => {
    const stop = stops.get(stopId);
    return stop ? [stop] : [];
  });
  const shape = shapes.get(service.shapeId);
  if (!shape?.length || shape.length < 2) {
    return stopPoints.map((stop) => ({
      lat: roundCoord(stop.lat),
      lng: roundCoord(stop.lng),
    }));
  }

  const ordered = [...shape].sort((a, b) => a.sequence - b.sequence);
  const path = [];
  const push = (point) => {
    const lat = roundCoord(point.lat);
    const lng = roundCoord(point.lng);
    const last = path.at(-1);
    if (last && last.lat === lat && last.lng === lng) return;
    path.push({ lat, lng });
  };

  let cursor = 0;
  for (const stop of stopPoints) {
    let match = null;
    for (let index = cursor; index < ordered.length - 1; index += 1) {
      const projection = projectSegment(stop, ordered[index], ordered[index + 1]);
      if (projection.dist <= SNAP_METERS) {
        match = { index, ...projection };
        break;
      }
      if (!match || projection.dist < match.dist) match = { index, ...projection };
    }

    if (match && match.dist <= SNAP_FALLBACK_METERS) {
      const from = path.length === 0 ? match.index : cursor + 1;
      for (let index = from; index <= match.index; index += 1) push(ordered[index]);
      push(stop);
      cursor = match.index;
    } else {
      push(stop);
    }
  }

  return path;
}

const MAX_LANDMARKS = 14;

function buildLandmarks(service) {
  const resolved = service.stops.flatMap((stopId, index) => {
    const stop = stops.get(stopId);
    if (!stop) return [];
    return [
      {
        id: `${service.code}-${service.direction}-${index}-${stopId}`,
        name: stop.name,
        coordinates: {
          lat: roundCoord(stop.lat),
          lng: roundCoord(stop.lng),
        },
      },
    ];
  });

  return decimate(resolved, MAX_LANDMARKS);
}

function scheduleLabel(schedules) {
  return DAY_ORDER.filter((day) => schedules[day])
    .map((day) => `${DAY_LABEL[day]} ${schedules[day]}`)
    .join(" · ");
}

const byCode = new Map();
for (const service of services.values()) {
  const list = byCode.get(service.code) ?? [];
  list.push(service);
  byCode.set(service.code, list);
}

function directionRank(direction) {
  return direction === "I" ? 0 : 1;
}

const lines = [...byCode.entries()]
  .map(([code, variants]) => {
    variants.sort((a, b) => directionRank(a.direction) - directionRank(b.direction));
    const ida = variants.find((variant) => variant.direction === "I") ?? variants[0];
    const built = variants.map((variant) => {
      const landmarks = buildLandmarks(variant);
      const directionLabel = variant.direction === "I" ? "Ida" : "Vuelta";
      return {
        id: `${code}-${variant.direction}`,
        code: `${code} ${directionLabel}`,
        name: `${directionLabel} hacia ${variant.headsign}`,
        origin: landmarks[0]?.name ?? "Origen",
        destination: variant.headsign || landmarks.at(-1)?.name || "Destino",
        schedule: scheduleLabel(variant.schedules) || "Horario no publicado",
        path: buildPath(variant),
        landmarks,
      };
    });

    const destinationSummary = ida.headsign;
    return {
      id: `line-${code}`,
      code,
      name: destinationSummary,
      operator: operatorForLine(code),
      color: ida.color.startsWith("#") ? ida.color : `#${ida.color}`,
      variants: built,
    };
  })
  .sort((a, b) => a.code.localeCompare(b.code, "es", { numeric: true }));

const stopList = [...stops.entries()].map(([id, stop]) => [
  id,
  stop.name,
  roundCoord(stop.lat),
  roundCoord(stop.lng),
]);
const stopIndex = new Map(stopList.map((row, index) => [row[0], index]));
const plannerServices = [...services.values()].map((service) => ({
  id: `${service.code}-${service.direction}`,
  code: service.code,
  direction: service.direction,
  headsign: service.headsign,
  color: service.color.startsWith("#") ? service.color : `#${service.color}`,
  stops: service.stops
    .map((stopId) => stopIndex.get(stopId))
    .filter((index) => index !== undefined),
}));

mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, `${JSON.stringify(packLines(lines, 1.5))}\n`);
writeFileSync(
  PLANNER_OUT,
  `${JSON.stringify({ stops: stopList, services: plannerServices })}\n`
);

const variantCount = lines.reduce((total, line) => total + line.variants.length, 0);
const stopCount = lines.reduce(
  (total, line) =>
    total + line.variants.reduce((sum, variant) => sum + variant.landmarks.length, 0),
  0
);
console.log(
  JSON.stringify(
    {
      lines: lines.length,
      variants: variantCount,
      landmarks: stopCount,
      bytes: Buffer.byteLength(JSON.stringify(lines)),
    },
    null,
    2
  )
);
