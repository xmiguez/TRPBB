import { describe, expect, it } from "vitest";
import {
  approachSpeed,
  describeHeadway,
  meanOfSegments,
  speedAtAlong,
  travelMeters,
  travelSeconds,
  type SpeedProfile,
} from "../learned-speed";
import { busEtaSeconds, estimatePlanTimes, planTrips, type TripPlace } from "../plan-trip";
import { MAP_STOPS, stopsForService } from "../map-stops";

const profile = (segments: Record<string, number>, extra: Partial<SpeedProfile> = {}): SpeedProfile => ({
  segments,
  meanMps: meanOfSegments(segments),
  headwayS: null,
  busesPerHour: null,
  ...extra,
});

describe("travelSeconds", () => {
  it("uses the default speed without a profile", () => {
    expect(travelSeconds(undefined, 0, 1000, 5)).toBeCloseTo(200, 5);
  });

  it("integrates stretch by stretch", () => {
    // 0-250 at 10 m/s, 250-500 at 5 m/s.
    const p = profile({ "0": 10, "1": 5 });
    expect(travelSeconds(p, 0, 500, 5.5)).toBeCloseTo(25 + 50, 5);
  });

  it("falls back to the service average for stretches without data", () => {
    const p = profile({ "0": 10 });
    expect(travelSeconds(p, 250, 500, 5.5)).toBeCloseTo(25, 5);
  });

  it("is symmetric and zero for an empty range", () => {
    const p = profile({ "0": 10 });
    expect(travelSeconds(p, 200, 0, 5)).toBe(travelSeconds(p, 0, 200, 5));
    expect(travelSeconds(p, 100, 100, 5)).toBe(0);
  });

  it("clamps absurd speeds", () => {
    expect(travelSeconds(profile({ "0": 0.1 }), 0, 100, 5)).toBeCloseTo(50, 5);
  });
});

describe("travelMeters", () => {
  it("matches a constant fallback speed", () => {
    expect(travelMeters(undefined, 0, 10, 8)).toBeCloseTo(80, 5);
  });

  it("slows on a learned stretch and speeds up on the next", () => {
    const p = profile({ "0": 4, "1": 10 });
    // 250 m at 4 m/s = 62.5 s; 7.5 s more at 10 m/s = 75 m.
    expect(travelMeters(p, 0, 70, 8)).toBeCloseTo(325, 5);
  });

  it("caps how far a stale fix can jump", () => {
    expect(travelMeters(undefined, 0, 60, 8, 400)).toBe(400);
  });
});

describe("speedAtAlong", () => {
  it("reads the stretch that contains that point", () => {
    const p = profile({ "0": 4, "1": 10 });
    expect(speedAtAlong(p, 100, 8)).toBe(4);
    expect(speedAtAlong(p, 300, 8)).toBe(10);
    expect(speedAtAlong(undefined, 100, 8)).toBe(8);
  });
});

describe("approachSpeed and headway text", () => {
  it("prefers the learned average", () => {
    expect(approachSpeed(profile({ "0": 8 }), 5.5)).toBe(8);
    expect(approachSpeed(undefined, 5.5)).toBe(5.5);
  });

  it("describes the observed headway", () => {
    expect(describeHeadway(profile({}, { headwayS: 400 }))).toBe("Cada ~7 min a esta hora (observado)");
    expect(describeHeadway(profile({}))).toBeNull();
  });
});

describe("learned speeds in ETAs", () => {
  it("shortens a bus ETA when the service runs faster than the default", () => {
    expect(busEtaSeconds(1000, undefined, Date.now(), 10)).toBeLessThan(busEtaSeconds(1000));
  });

  it("changes the trip estimate when a faster profile exists", () => {
    const service = MAP_STOPS.find((stop) => stop.lines.length > 0)!.lines[0];
    const stops = stopsForService(service.serviceId);
    const place = (stop: (typeof stops)[number]): TripPlace => ({
      id: `stop:${stop.id}`,
      label: stop.name,
      lat: stop.lat,
      lng: stop.lng,
    });
    const [plan] = planTrips(place(stops[1]), place(stops[Math.min(stops.length - 1, 14)]));
    const serviceId = plan.legs[0].serviceId;
    const fast = profile({}, { meanMps: 13 });
    const slow = profile({}, { meanMps: 3 });
    const withFast = estimatePlanTimes(plan, null, null, Date.now(), { [serviceId]: fast });
    const withSlow = estimatePlanTimes(plan, null, null, Date.now(), { [serviceId]: slow });
    expect(withFast.destSeconds).toBeLessThan(withSlow.destSeconds);
  });
});
