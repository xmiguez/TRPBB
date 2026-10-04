import type { Coordinates } from "@/lib/types";
import { metersBetween } from "@/lib/predict-bus";

export type WalkRoute = {
  points: Coordinates[];
  meters: number;
};

/** Shorter hops are walked without needing a drawn path. */
export const MIN_WALK_METERS = 25;
/** Longer legs never come out of the planner; refuse them to keep the router cheap. */
export const MAX_WALK_METERS = 1500;

export function walkKey(from: Coordinates, to: Coordinates) {
  return `${from.lat.toFixed(5)},${from.lng.toFixed(5)}>${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;
}

export function polylineLength(points: Coordinates[]) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += metersBetween(points[i - 1], points[i]);
  return total;
}

/** The straight line used while the real walking path loads, or when there is none. */
export function straightWalk(from: Coordinates, to: Coordinates): WalkRoute {
  return {
    points: [
      { lat: from.lat, lng: from.lng },
      { lat: to.lat, lng: to.lng },
    ],
    meters: Math.round(metersBetween(from, to)),
  };
}

/**
 * Reads the geometry of an OSRM-style foot route, anchoring both ends on the exact
 * origin and destination so the drawn path always touches the pins.
 */
export function parseFootRoute(
  payload: unknown,
  from: Coordinates,
  to: Coordinates
): WalkRoute | null {
  const route = (payload as { routes?: { geometry?: { coordinates?: unknown } }[] } | null)
    ?.routes?.[0];
  const raw = route?.geometry?.coordinates;
  if (!Array.isArray(raw) || raw.length < 2) return null;

  const middle: Coordinates[] = [];
  for (const pair of raw) {
    if (!Array.isArray(pair)) return null;
    const lng = Number(pair[0]);
    const lat = Number(pair[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    middle.push({ lat, lng });
  }

  const points = [{ lat: from.lat, lng: from.lng }, ...middle, { lat: to.lat, lng: to.lng }];
  return { points, meters: Math.round(polylineLength(points)) };
}

/** The point halfway along the path, where its distance label sits. */
export function midpointOf(points: Coordinates[]): Coordinates {
  const half = polylineLength(points) / 2;
  let walked = 0;
  for (let i = 1; i < points.length; i += 1) {
    const step = metersBetween(points[i - 1], points[i]);
    if (walked + step >= half && step > 0) {
      const t = (half - walked) / step;
      return {
        lat: points[i - 1].lat + (points[i].lat - points[i - 1].lat) * t,
        lng: points[i - 1].lng + (points[i].lng - points[i - 1].lng) * t,
      };
    }
    walked += step;
  }
  return points[points.length - 1];
}
