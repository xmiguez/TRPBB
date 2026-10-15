import type { Coordinates, LiveBus } from "@/lib/types";
import { speedAtAlong, travelMeters, type SpeedProfile } from "@/lib/learned-speed";

const EARTH = 6371000;
const DEFAULT_SPEED = 7.6;
const MAX_SPEED = 16;
const STOP_SPEED = 1.5;
const MAX_AGE_S = 52;
const MAX_LEAD_M = 350;
const EXTRA_LAG_S = 8;
const OFF_PATH_M = 180;

/**
 * Metres the map icon is placed ahead of a GPS fix: feed age plus the extra lag,
 * at a steady `speed`, and never past `MAX_LEAD_M`.
 */
export function projectedLeadMeters(seenAt: string, now: number, speed: number) {
  if (!(speed > 0)) return 0;
  const age = leadAgeSeconds(seenAt, now);
  if (!(age > 0)) return 0;
  return Math.min(speed * age, MAX_LEAD_M);
}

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
  /** Last GPS position along the path, used to avoid snapping to overlapping stretches. */
  along?: number;
  path?: PathIndex | null;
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

const GLIDE_SNAP_M = 500;
const GLIDE_CATCH_S = 14;
const GLIDE_MIN_RATIO = 0.65;
const GLIDE_MAX_RATIO = 1.35;
const GLIDE_MAX_AHEAD_M = 70;
const GLIDE_ACCEL = 0.8;

function desiredGlideSpeed(gap: number, cruise: number) {
  if (cruise <= 0) return gap > 0 ? Math.max(0.8, Math.min(gap / 3, 8)) : 0;
  if (gap < -GLIDE_MAX_AHEAD_M) return 0;
  return Math.max(
    cruise * GLIDE_MIN_RATIO,
    Math.min(cruise * GLIDE_MAX_RATIO, cruise + gap / GLIDE_CATCH_S)
  );
}

/**
 * Advances a displayed along-path distance toward the projected one. A moving bus keeps
 * cruising at a steady pace (a bit slower when ahead of the projection, a bit faster when
 * behind) and never reverses, so it doesn't freeze when the projection hits its cap
 * between GPS fixes. `speed` is the current speed; it changes gradually (null = no easing).
 */
export function glideStep(
  shown: number,
  speed: number | null,
  target: number,
  cruise: number,
  dt: number
) {
  const gap = target - shown;
  if (Math.abs(gap) > GLIDE_SNAP_M) return { along: target, speed: cruise };

  const desired = desiredGlideSpeed(gap, cruise);
  if (desired === 0 && gap <= 0) return { along: shown, speed: 0 };

  const maxChange = GLIDE_ACCEL * dt;
  const next =
    speed === null ? desired : speed + Math.max(-maxChange, Math.min(maxChange, desired - speed));
  const along = shown + next * dt;
  if (cruise <= 0 && along >= target - 0.2) return { along: Math.max(shown, target), speed: 0 };
  return { along, speed: next };
}

export function glideAlong(shown: number, target: number, cruise: number, dt: number) {
  return glideStep(shown, null, target, cruise, dt).along;
}

export type BusGlide = {
  path: PathIndex;
  /** Projected distance along `path`, in meters. */
  along: number;
  /** Distance along `path` of the raw GPS fix, in meters. */
  fixAlong: number;
  /** Cruise speed in m/s; 0 when the bus is considered stopped. */
  speed: number;
};

export type PredictedBus = LiveBus & { glide?: BusGlide };

function glideOf(path: PathIndex, along: number, fixAlong: number, speed: number): BusGlide {
  return { path, along, fixAlong, speed };
}

function leadAgeSeconds(seenAt: string, now: number) {
  return Math.min(ageSeconds(seenAt, now) + EXTRA_LAG_S, MAX_AGE_S);
}

function leadMeters(
  along: number,
  age: number,
  fallbackMps: number,
  profile?: SpeedProfile
) {
  if (fallbackMps <= 0 || age <= 0) return 0;
  return travelMeters(profile, along, age, fallbackMps, MAX_LEAD_M);
}

/**
 * Where the bus sits on this route right now: GPS snapped to the path, then advanced
 * by the same feed-lag lead as the map icon.
 */
export function projectedOnPath(
  path: PathIndex,
  bus: LiveBus,
  now = Date.now(),
  profile?: SpeedProfile
) {
  const fix = locateOnPath(path, bus);
  if (bus.estimated) return fix;
  const age = leadAgeSeconds(bus.seenAt, now);
  const speed = Math.max(DEFAULT_SPEED, 6);
  const lead = leadMeters(fix.along, age, speed, profile);
  if (lead < 8) return fix;
  const along = Math.min(fix.along + lead, path.length);
  const next = pointAlongPath(path, along);
  return { along, dist: fix.dist, point: next.point, heading: next.heading };
}

export function predictBus(
  bus: LiveBus,
  path: PathIndex | null,
  motion: BusMotion | undefined,
  now: number,
  profile?: SpeedProfile
): PredictedBus {
  // A timetable train has no GPS lead. Keep it on the rail so its nose follows the track
  // instead of the heading it had when the marker was created.
  if (bus.estimated) {
    if (!path) return bus;
    const located = locateOnPath(path, bus);
    if (located.dist > OFF_PATH_M) return bus;
    return {
      ...bus,
      lat: located.point.lat,
      lng: located.point.lng,
      bearing: located.heading,
      glide: glideOf(path, located.along, located.along, 0),
    };
  }

  const stopped = motion?.speed === 0;
  const speed = stopped ? 0 : Math.max(motion?.speed ?? DEFAULT_SPEED, 6);
  let located = path ? locateOnPath(path, bus, Math.max(0, (motion?.along ?? 0) - 150)) : null;
  if (path && located && located.dist > OFF_PATH_M) located = locateOnPath(path, bus);
  const onPath = path && located && located.dist <= OFF_PATH_M ? { path, located } : null;
  const cruise = stopped ? 0 : speedAtAlong(profile, located?.along ?? 0, speed);

  if (stopped) {
    if (!onPath) return bus;
    return { ...bus, bearing: onPath.located.heading, glide: glideOf(onPath.path, onPath.located.along, onPath.located.along, speed) };
  }

  const age = leadAgeSeconds(bus.seenAt, now);

  if (onPath) {
    const lead = leadMeters(onPath.located.along, age, speed, profile);
    if (lead < 8) {
      return { ...bus, bearing: onPath.located.heading, glide: glideOf(onPath.path, onPath.located.along, onPath.located.along, cruise) };
    }
    const along = Math.min(onPath.located.along + lead, onPath.path.length);
    const next = pointAlongPath(onPath.path, along);
    return {
      ...bus,
      lat: next.point.lat,
      lng: next.point.lng,
      bearing: next.heading,
      glide: glideOf(onPath.path, along, onPath.located.along, cruise),
    };
  }

  const lead = projectedLeadMeters(bus.seenAt, now, speed);
  if (lead < 8) return bus;
  const moved = moveByBearing(bus, bus.bearing, lead);
  return { ...bus, lat: moved.lat, lng: moved.lng };
}
