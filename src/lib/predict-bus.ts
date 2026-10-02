import type { Coordinates, LiveBus } from "@/lib/types";

const EARTH = 6371000;
const DEFAULT_SPEED = 7.6;
const MAX_SPEED = 16;
const STOP_SPEED = 1.5;
const MAX_AGE_S = 48;
const MAX_LEAD_M = 340;
const EXTRA_LAG_S = 10;
const OFF_PATH_M = 180;

export type PathIndex = {
  points: Coordinates[];
  cum: number[];
  length: number;
};

export function metersBetween(from: Coordinates, to: Coordinates) {
  const dLat = ((to.lat - from.lat) * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH * Math.asin(Math.sqrt(h));
}

export function buildPathIndex(points: Coordinates[]): PathIndex | null {
  if (points.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < points.length; i += 1) {
    cum.push(cum[i - 1] + metersBetween(points[i - 1], points[i]));
  }
  return { points, cum, length: cum[cum.length - 1] };
}

function heading(from: Coordinates, to: Coordinates) {
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function locateOnPath(path: PathIndex, point: Coordinates) {
  let bestDist = Infinity;
  let bestAlong = 0;
  let bestPoint = path.points[0];
  let bestHeading = 0;

  for (let i = 1; i < path.points.length; i += 1) {
    const a = path.points[i - 1];
    const b = path.points[i];
    const projected = projectOnSegment(point, a, b);
    if (projected.dist < bestDist) {
      bestDist = projected.dist;
      bestAlong = path.cum[i - 1] + projected.t * (path.cum[i] - path.cum[i - 1]);
      bestPoint = projected.point;
      bestHeading = heading(a, b);
    }
  }

  return { along: bestAlong, dist: bestDist, point: bestPoint, heading: bestHeading };
}

export function pointAlongPath(path: PathIndex, along: number) {
  const target = Math.min(Math.max(along, 0), path.length);
  let i = 1;
  while (i < path.cum.length && path.cum[i] < target) i += 1;
  const a = path.points[i - 1];
  const b = path.points[i] ?? a;
  const span = path.cum[i] - path.cum[i - 1] || 1;
  const t = (target - path.cum[i - 1]) / span;
  return {
    point: {
      lat: a.lat + (b.lat - a.lat) * t,
      lng: a.lng + (b.lng - a.lng) * t,
    },
    heading: heading(a, b),
  };
}

function projectOnSegment(p: Coordinates, a: Coordinates, b: Coordinates) {
  const lat0 = (p.lat * Math.PI) / 180;
  const mx = (lng: number) => lng * Math.cos(lat0) * 111_320;
  const my = (lat: number) => lat * 110_540;
  const ax = mx(a.lng);
  const ay = my(a.lat);
  const bx = mx(b.lng);
  const by = my(b.lat);
  const px = mx(p.lng);
  const py = my(p.lat);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2));
  const point = {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
  };
  return { point, t, dist: metersBetween(p, point) };
}

function ageSeconds(seenAt: string, now: number) {
  const seen = Date.parse(seenAt);
  if (!Number.isFinite(seen)) return 0;
  return Math.max(0, (now - seen) / 1000);
}

function moveByBearing(point: Coordinates, bearing: number, meters: number): Coordinates {
  const rad = (bearing * Math.PI) / 180;
  const lat = point.lat + (meters * Math.cos(rad)) / 110_540;
  const lng =
    point.lng +
    (meters * Math.sin(rad)) / (111_320 * Math.cos((point.lat * Math.PI) / 180));
  return { lat, lng };
}

export type BusMotion = {
  plate: string;
  seenAt: string;
  speed: number;
  lat: number;
  lng: number;
};

export function estimateSpeed(previous: BusMotion | undefined, current: LiveBus, path: PathIndex | null) {
  if (!previous || previous.seenAt === current.seenAt) {
    return previous?.speed ?? DEFAULT_SPEED;
  }

  const dt = (Date.parse(current.seenAt) - Date.parse(previous.seenAt)) / 1000;
  if (!(dt > 4)) return previous.speed || DEFAULT_SPEED;

  let travelled = metersBetween(previous, current);
  if (path) {
    const from = locateOnPath(path, previous);
    const to = locateOnPath(path, current);
    if (from.dist <= OFF_PATH_M && to.dist <= OFF_PATH_M) {
      const along = to.along - from.along;
      if (along > 0) travelled = along;
    }
  }

  const measured = travelled / dt;
  if (dt >= 28 && travelled < 10) return 0;
  if (measured < STOP_SPEED) return DEFAULT_SPEED;
  return Math.min(MAX_SPEED, Math.max(measured, 6));
}

export function predictBus(
  bus: LiveBus,
  path: PathIndex | null,
  motion: BusMotion | undefined,
  now: number
): LiveBus {
  const stopped = motion?.speed === 0;
  if (stopped) return bus;

  const speed = Math.max(motion?.speed ?? DEFAULT_SPEED, 6);
  const age = Math.min(ageSeconds(bus.seenAt, now) + EXTRA_LAG_S, MAX_AGE_S);
  const lead = Math.min(speed * age, MAX_LEAD_M);
  if (lead < 8) return bus;

  if (path) {
    const located = locateOnPath(path, bus);
    if (located.dist <= OFF_PATH_M) {
      const next = pointAlongPath(path, Math.min(located.along + lead, path.length));
      return { ...bus, lat: next.point.lat, lng: next.point.lng, bearing: next.heading };
    }
  }

  const moved = moveByBearing(bus, bus.bearing, lead);
  return { ...bus, lat: moved.lat, lng: moved.lng };
}
