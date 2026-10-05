import type { Coordinates, LiveBus } from "@/lib/types";

const EARTH = 6371000;
const DEFAULT_SPEED = 5.5;
const MAX_SPEED = 16;
const SPEED_BLEND = 0.4;
// Measured on the live feed: Transapp fixes are never fresher than ~30 s, the median
// is ~40 s and one in ten is over 75 s old, arriving ~30 s apart. The speed estimate
// already averages in stops at bus stops and lights, so nearly all of that age can be
// projected (a full replay would still overshoot the odd long dwell). Tuned by eye
// against the street: 0.65 over 60 s and 0.8 left buses behind, 0.95 over 90 s put them ahead.
export const LEAD_SCALE = 0.87;
export const MAX_LEAD_S = 75;
const BACK_TOLERANCE_M = 60;
// How hard the marker chases its target: gap / TAU extra m/s, between a slow
// crawl and double the bus speed, so catching up reads as driving, not jumping.
const CHASE_TAU_S = 14;
const CHASE_MAX = 2;
const CHASE_MIN = 0.5;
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

export function locateOnPath(path: PathIndex, point: Coordinates, minAlong = 0) {
  let bestDist = Infinity;
  let bestAlong = minAlong;
  let bestPoint = path.points[0];
  let bestHeading = 0;

  for (let i = 1; i < path.points.length; i += 1) {
    const a = path.points[i - 1];
    const b = path.points[i];
    const span = path.cum[i] - path.cum[i - 1];
    const projected = projectOnSegment(point, a, b);
    const along = path.cum[i - 1] + projected.t * span;
    if (along < minAlong) continue;
    if (projected.dist < bestDist) {
      bestDist = projected.dist;
      bestAlong = along;
      bestPoint = projected.point;
      bestHeading = heading(a, b);
    }
  }

  if (bestDist === Infinity) {
    if (minAlong > 0) return locateOnPath(path, point);
    return { along: 0, dist: Infinity, point: path.points[0], heading: 0 };
  }

  return { along: bestAlong, dist: bestDist, point: bestPoint, heading: bestHeading };
}

export function slicePathBetween(
  path: PathIndex | Coordinates[],
  from: Coordinates,
  to: Coordinates
): Coordinates[] {
  const index = Array.isArray(path) ? buildPathIndex(path) : path;
  if (!index) return [from, to];
  const start = locateOnPath(index, from);
  const end = locateOnPath(index, to, start.along - 12);
  const alongStart = Math.min(start.along, end.along);
  const alongEnd = Math.max(start.along, end.along);
  const first = alongStart === start.along ? start.point : end.point;
  const last = alongEnd === end.along ? end.point : start.point;
  const points: Coordinates[] = [first];
  for (let i = 0; i < index.points.length; i += 1) {
    const along = index.cum[i];
    if (along <= alongStart || along >= alongEnd) continue;
    const point = index.points[i];
    const prev = points[points.length - 1];
    if (prev.lat === point.lat && prev.lng === point.lng) continue;
    points.push(point);
  }
  const tail = points[points.length - 1];
  if (!tail || tail.lat !== last.lat || tail.lng !== last.lng) points.push(last);
  return points.length >= 2 ? points : [from, to];
}

export function pointAlongPath(path: PathIndex, along: number) {
  const target = Math.min(Math.max(along, 0), path.length);
  let low = 1;
  let high = path.cum.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (path.cum[mid] < target) low = mid + 1;
    else high = mid;
  }
  const i = low;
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

const MAX_STEP_S = 1.2;
const SNAP_M = 1500;

export type BusMotion = {
  plate: string;
  seenAt: string;
  speed: number;
  lat: number;
  lng: number;
  gpsLat: number;
  gpsLng: number;
  gpsAlong: number | null;
  path: PathIndex | null;
  along: number | null;
  heading: number;
  at: number;
};

function gpsPoint(motion: BusMotion): Coordinates {
  return { lat: motion.gpsLat, lng: motion.gpsLng };
}

export function estimateSpeed(previous: BusMotion | undefined, current: LiveBus, path: PathIndex | null) {
  if (!previous || previous.seenAt === current.seenAt) {
    return previous?.speed ?? DEFAULT_SPEED;
  }

  const dt = (Date.parse(current.seenAt) - Date.parse(previous.seenAt)) / 1000;
  if (!(dt > 4)) return previous.speed;

  const lastGps = gpsPoint(previous);
  let travelled = metersBetween(lastGps, current);
  if (path) {
    const from = locateOnPath(path, lastGps);
    const to = locateOnPath(path, current);
    if (from.dist <= OFF_PATH_M && to.dist <= OFF_PATH_M) {
      travelled = Math.max(0, to.along - from.along);
    }
  }

  if (dt >= 28 && travelled < 10) return 0;
  const measured = Math.min(MAX_SPEED, travelled / dt);
  // Averaged with the previous estimate so stops at bus stops and lights pull the
  // speed down: the lead covers ~a minute, not the speed between two stops.
  if (previous.speed <= 0) return measured;
  return previous.speed * (1 - SPEED_BLEND) + measured * SPEED_BLEND;
}

function syncLead(speed: number, seenAt: string, now: number) {
  return speed * LEAD_SCALE * Math.min(ageSeconds(seenAt, now), MAX_LEAD_S);
}

// Metres per second the marker should move this tick. Behind its target it speeds
// up (up to 2x), ahead of it it slows down but keeps rolling, so it never freezes,
// never reverses and never teleports.
function chaseRate(gap: number, cruise: number) {
  if (cruise <= 0) return gap > 0 ? Math.min(gap / CHASE_TAU_S, 3) : 0;
  return Math.max(cruise * CHASE_MIN, Math.min(cruise * CHASE_MAX, cruise + gap / CHASE_TAU_S));
}

function gpsAlongFor(bus: LiveBus, path: PathIndex | null, motion: BusMotion | undefined) {
  if (!path) return null;
  if (motion && motion.path === path && motion.gpsLat === bus.lat && motion.gpsLng === bus.lng) {
    return motion.gpsAlong;
  }
  // Buses never reverse along their route; ignoring earlier segments keeps loops
  // and overlapping streets from snapping the fix backwards.
  if (motion && motion.path === path && motion.gpsAlong != null) {
    const forward = locateOnPath(path, bus, Math.max(0, motion.gpsAlong - BACK_TOLERANCE_M));
    if (forward.dist <= OFF_PATH_M) return Math.max(forward.along, motion.gpsAlong);
  }
  const located = locateOnPath(path, bus);
  return located.dist <= OFF_PATH_M ? located.along : null;
}

function follow(current: number | null | undefined, target: number, cruise: number, dt: number) {
  if (current == null) return target;
  const gap = target - current;
  if (gap > SNAP_M || gap < -SNAP_M) return target;
  const step = chaseRate(gap, cruise) * dt;
  return current + (gap > 0 ? Math.min(step, gap) : step);
}

function finishMotion(
  bus: LiveBus,
  speed: number,
  point: Coordinates,
  heading: number,
  along: number | null,
  gpsAlong: number | null,
  path: PathIndex | null,
  now: number
): { bus: LiveBus; motion: BusMotion } {
  return {
    bus: { ...bus, lat: point.lat, lng: point.lng, bearing: heading },
    motion: {
      plate: bus.plate,
      seenAt: bus.seenAt,
      speed,
      lat: point.lat,
      lng: point.lng,
      gpsLat: bus.lat,
      gpsLng: bus.lng,
      gpsAlong,
      path,
      along,
      heading,
      at: now,
    },
  };
}

export function predictBus(
  bus: LiveBus,
  path: PathIndex | null,
  motion: BusMotion | undefined,
  now: number,
  speed = motion?.speed ?? DEFAULT_SPEED
): { bus: LiveBus; motion: BusMotion } {
  const dt = motion ? Math.min(MAX_STEP_S, Math.max(0, (now - motion.at) / 1000)) : 0;
  const stopped = speed === 0;
  const cruise = stopped ? 0 : Math.max(speed, 1);
  const lead = stopped ? 0 : syncLead(cruise, bus.seenAt, now);
  const gpsAlong = gpsAlongFor(bus, path, motion);

  if (path && gpsAlong != null) {
    const target = Math.min(gpsAlong + lead, path.length);
    const previous = motion?.path === path ? motion.along : null;
    const along = Math.min(Math.max(follow(previous, target, cruise, dt), 0), path.length);
    const next = pointAlongPath(path, along);
    return finishMotion(bus, speed, next.point, next.heading, along, gpsAlong, path, now);
  }

  const heading = bus.bearing || motion?.heading || 0;
  const target = moveByBearing(bus, heading, lead);
  if (!motion) {
    return finishMotion(bus, speed, target, heading, null, null, path, now);
  }
  const from = { lat: motion.lat, lng: motion.lng };
  const gap = metersBetween(from, target);
  if (gap > SNAP_M) {
    return finishMotion(bus, speed, target, heading, null, null, path, now);
  }
  const rad = (heading * Math.PI) / 180;
  const dx = (target.lng - from.lng) * 111_320 * Math.cos((from.lat * Math.PI) / 180);
  const dy = (target.lat - from.lat) * 110_540;
  const ahead = dx * Math.sin(rad) + dy * Math.cos(rad);
  const step = chaseRate(ahead, cruise) * dt;
  if (ahead <= 0 || gap < 0.05) {
    const crawl = moveByBearing(from, heading, Math.max(0, step));
    return finishMotion(bus, speed, crawl, heading, null, null, path, now);
  }
  const t = Math.min(1, step / gap);
  const point = {
    lat: from.lat + (target.lat - from.lat) * t,
    lng: from.lng + (target.lng - from.lng) * t,
  };
  return finishMotion(bus, speed, point, heading, null, null, path, now);
}
