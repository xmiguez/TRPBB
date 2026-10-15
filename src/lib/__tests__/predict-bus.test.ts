import { describe, expect, it } from "vitest";
import {
  buildPathIndex,
  glideAlong,
  locateOnPath,
  metersBetween,
  pointAlongPath,
  predictBus,
  projectedOnPath,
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

describe("timetable trains", () => {
  it("points a train along the rail instead of keeping a stale heading", () => {
    const now = Date.now();
    const onRail = bus(-73.09, 0, now);
    const placed = predictBus(
      { ...onRail, bearing: 0, estimated: true },
      path,
      undefined,
      now
    );
    expect(placed.bearing).toBeGreaterThan(80);
    expect(placed.bearing).toBeLessThan(100);
    expect(placed.glide?.speed).toBe(0);
    expect(placed.glide?.path).toBe(path);
  });
});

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

describe("glideAlong", () => {
  it("keeps cruising when the projection is frozen, without running away", () => {
    let shown = 100;
    for (let i = 0; i < 60 * 30; i += 1) shown = glideAlong(shown, 100, 8, 1 / 60);
    expect(shown).toBeGreaterThan(100);
    expect(shown).toBeLessThan(100 + 75);
  });

  it("speeds up to catch a projection that is ahead, never going backwards", () => {
    const cruising = glideAlong(0, 0, 8, 1) - 0;
    const catching = glideAlong(0, 200, 8, 1) - 0;
    expect(catching).toBeGreaterThan(cruising);
    expect(glideAlong(100, 0, 8, 1)).toBeGreaterThanOrEqual(100);
  });

  it("snaps on large gaps and settles a stopped bus on its fix", () => {
    expect(glideAlong(0, 900, 8, 0.016)).toBe(900);
    let shown = 0;
    for (let i = 0; i < 60 * 25; i += 1) shown = glideAlong(shown, 50, 0, 1 / 60);
    expect(shown).toBeCloseTo(50, 0);
  });

  it("never moves a bus backwards, moving or stopped", () => {
    expect(glideAlong(100, 80, 0, 1)).toBe(100);
    expect(glideAlong(100, 20, 8, 1)).toBe(100);
    for (const cruise of [0, 8]) {
      let shown = 100;
      for (let i = 0; i < 600; i += 1) {
        const next = glideAlong(shown, 60 + (i % 7) * 10, cruise, 1 / 60);
        expect(next).toBeGreaterThanOrEqual(shown);
        shown = next;
      }
    }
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
    expect(metersBetween(bus(-73.09, 0, now), ancient)).toBeLessThanOrEqual(350 + 1);
  });

  it("keeps a stopped bus where the GPS says it is", () => {
    const result = predictBus(bus(-73.09, 40, now), path, motion(0), now);
    expect(result.lng).toBeCloseTo(-73.09, 5);
  });
});

describe("projectedOnPath", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");

  it("advances a stale GPS the same way the map icon does", () => {
    const fresh = projectedOnPath(path, bus(-73.09, 0, now), now);
    const stale = projectedOnPath(path, bus(-73.09, 20, now), now);
    expect(stale.along).toBeGreaterThan(fresh.along);
    const predicted = predictBus(bus(-73.09, 20, now), path, undefined, now);
    expect(stale.along).toBeCloseTo(predicted.glide!.along, 5);
  });

  it("advances less through a slow learned stretch than a fast one", () => {
    const slow = { segments: { "0": 3 }, meanMps: 3, headwayS: null, busesPerHour: null };
    const fast = { segments: { "0": 12 }, meanMps: 12, headwayS: null, busesPerHour: null };
    const alongSlow = projectedOnPath(path, bus(-73.09, 20, now), now, slow).along;
    const alongFast = projectedOnPath(path, bus(-73.09, 20, now), now, fast).along;
    expect(alongFast).toBeGreaterThan(alongSlow);
    const predictedSlow = predictBus(bus(-73.09, 20, now), path, undefined, now, slow);
    expect(alongSlow).toBeCloseTo(predictedSlow.glide!.along, 5);
  });
});
