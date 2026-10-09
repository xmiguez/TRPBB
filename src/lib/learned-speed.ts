/** Learned bus speeds for one service at the current hour, as served by /api/speeds. */
export type SpeedProfile = {
  /** Median moving speed (m/s) per 250 m stretch of route, keyed by stretch number. */
  segments: Record<string, number>;
  meanMps: number | null;
  headwayS: number | null;
  busesPerHour: number | null;
};

export const SEGMENT_M = 250;
const MIN_MPS = 2;
const MAX_MPS = 14;

export function clampSpeed(value: number) {
  return Math.min(MAX_MPS, Math.max(MIN_MPS, value));
}

/** Average of the stretch speeds, or null when nothing was learned. */
export function meanOfSegments(segments: Record<string, number>) {
  const values = Object.values(segments);
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function stretchSpeed(profile: SpeedProfile | undefined, along: number, fallbackMps: number) {
  const learned = profile?.segments[String(Math.floor(Math.max(0, along) / SEGMENT_M))] ?? profile?.meanMps;
  return learned != null ? clampSpeed(learned) : fallbackMps;
}

/** Typical speed on the stretch that contains `along`, else the service average, else `fallbackMps`. */
export function speedAtAlong(profile: SpeedProfile | undefined, along: number, fallbackMps: number) {
  return stretchSpeed(profile, along, fallbackMps);
}

/** Time to drive from one point of the route to another, stretch by stretch. */
export function travelSeconds(
  profile: SpeedProfile | undefined,
  fromAlong: number,
  toAlong: number,
  fallbackMps: number
) {
  const start = Math.min(fromAlong, toAlong);
  const end = Math.max(fromAlong, toAlong);
  if (end <= start) return 0;

  let seconds = 0;
  let cursor = start;
  while (cursor < end) {
    const stretchEnd = Math.min(end, (Math.floor(cursor / SEGMENT_M) + 1) * SEGMENT_M);
    seconds += (stretchEnd - cursor) / stretchSpeed(profile, cursor, fallbackMps);
    cursor = stretchEnd;
  }
  return seconds;
}

/**
 * How far a bus gets in `seconds` starting at `fromAlong`, using learned stretch
 * speeds when they exist. Caps at `maxMeters` so a stale fix cannot jump the route.
 */
export function travelMeters(
  profile: SpeedProfile | undefined,
  fromAlong: number,
  seconds: number,
  fallbackMps: number,
  maxMeters = Infinity
) {
  if (!(seconds > 0) || !(maxMeters > 0)) return 0;
  let remaining = seconds;
  let along = Math.max(0, fromAlong);
  let meters = 0;
  while (remaining > 0 && meters < maxMeters) {
    const speed = Math.max(stretchSpeed(profile, along, fallbackMps), 0.1);
    const stretchEnd = (Math.floor(along / SEGMENT_M) + 1) * SEGMENT_M;
    const step = Math.min(stretchEnd - along, maxMeters - meters, speed * remaining);
    if (step <= 0) break;
    along += step;
    meters += step;
    remaining -= step / speed;
  }
  return meters;
}

/** Speed to use for a bus approaching a stop: the service average, else the default. */
export function approachSpeed(profile: SpeedProfile | undefined, fallbackMps: number) {
  return profile?.meanMps != null ? clampSpeed(profile.meanMps) : fallbackMps;
}

export function describeHeadway(profile: SpeedProfile | undefined) {
  if (!profile || profile.headwayS == null) return null;
  const minutes = Math.max(1, Math.round(profile.headwayS / 60));
  return `Cada ~${minutes} min a esta hora (observado)`;
}
