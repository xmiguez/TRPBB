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

  it("projects a stale fix forward, but not past a minute and a quarter of travel", () => {
    const fresh = predictBus(bus(-73.09, 0, now), path, undefined, now, 6);
    const stale = predictBus(bus(-73.09, 30, now), path, undefined, now, 6);
    const ancient = predictBus(bus(-73.09, 600, now), path, undefined, now, 6);

    expect(fresh.bus.lng).toBeCloseTo(-73.09, 5);
    expect(stale.bus.lng).toBeGreaterThan(fresh.bus.lng);
    const maxLead = metersBetween(fresh.bus, ancient.bus);
    expect(maxLead).toBeLessThanOrEqual(6 * 75 + 1);
  });

  it("never moves a bus backwards while it chases a new fix", () => {
    let motion: BusMotion | undefined;
    let clock = now;
    let lastAlong = -1;

    for (let tick = 0; tick < 240; tick += 1) {
      // A new, slightly behind GPS fix arrives every 30 s.
      const fix = tick % 120 === 0 ? -73.09 + (tick / 120) * 0.0005 : null;
      const current = bus(fix ?? -73.09, 20, clock);
      const result = predictBus(current, path, motion, clock, 6);
      motion = result.motion;
      const along = motion.along ?? 0;
      expect(along).toBeGreaterThanOrEqual(lastAlong - 0.001);
      lastAlong = along;
      clock += 250;
    }
  });

  it("keeps a stopped bus where the GPS says it is", () => {
    const result = predictBus(bus(-73.09, 40, now), path, undefined, now, 0);
    expect(result.bus.lng).toBeCloseTo(-73.09, 5);
  });
});
