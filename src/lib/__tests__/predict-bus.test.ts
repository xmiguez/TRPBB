import { describe, expect, it } from "vitest";
import {
  buildPathIndex,
  locateOnPath,
  metersBetween,
  pointAlongPath,
  predictBus,
  type BusMotion,
} from "@/lib/predict-bus";
import type { LiveBus } from "@/lib/types";

// ~3 km due east along a parallel, in 31 points.
const points = Array.from({ length: 31 }, (_, i) => ({
  lat: -36.8,
  lng: -73.1 + i * 0.001,
}));
const path = buildPathIndex(points)!;

function bus(lng: number, ageSeconds: number, now: number): LiveBus {
  return {
    plate: "ABCD12",
    lat: -36.8,
    lng,
    bearing: 90,
    direction: "I",
    seenAt: new Date(now - ageSeconds * 1000).toISOString(),
  };
}

describe("path geometry", () => {
  it("measures the path length", () => {
    expect(path.length).toBeCloseTo(metersBetween(points[0], points[30]), 0);
  });

  it("locates a point and projects it back", () => {
    const located = locateOnPath(path, { lat: -36.8001, lng: -73.0905 });
    expect(located.dist).toBeLessThan(20);
    const back = pointAlongPath(path, located.along);
    expect(back.point.lng).toBeCloseTo(-73.0905, 4);
  });
});

describe("predictBus", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");

  const motion = (speed: number): BusMotion => ({
    plate: "ABCD12",
    seenAt: new Date(now).toISOString(),
    speed,
    lat: -36.8,
    lng: -73.09,
  });

  it("projects a stale fix forward along the path, capped at the maximum lead", () => {
    const fresh = predictBus(bus(-73.09, 0, now), path, motion(8), now);
    const stale = predictBus(bus(-73.09, 20, now), path, motion(8), now);
    const ancient = predictBus(bus(-73.09, 600, now), path, motion(8), now);

    expect(stale.lng).toBeGreaterThan(fresh.lng);
    expect(ancient.lng).toBeGreaterThanOrEqual(stale.lng);
    expect(metersBetween(bus(-73.09, 0, now), ancient)).toBeLessThanOrEqual(340 + 1);
  });

  it("keeps a stopped bus where the GPS says it is", () => {
    const result = predictBus(bus(-73.09, 40, now), path, motion(0), now);
    expect(result.lng).toBeCloseTo(-73.09, 5);
  });
});
