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
    const segment = Math.floor(cursor / SEGMENT_M);
    const stretchEnd = Math.min(end, (segment + 1) * SEGMENT_M);
    const learned = profile?.segments[String(segment)] ?? profile?.meanMps ?? fallbackMps;
    seconds += (stretchEnd - cursor) / clampSpeed(learned);
    cursor = stretchEnd;
  }
  return seconds;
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
