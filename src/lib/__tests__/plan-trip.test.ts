import { describe, expect, it } from "vitest";
import { MAP_STOPS, stopsForService } from "@/lib/map-stops";
import { busEtaSeconds, estimatePlanTimes, planTrips, type TripPlace } from "@/lib/plan-trip";

function place(stop: { id: string; name: string; lat: number; lng: number }): TripPlace {
  return { id: `stop:${stop.id}`, label: stop.name, lat: stop.lat, lng: stop.lng };
}

describe("busEtaSeconds", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");

  it("is shorter for older fixes because the bus kept moving", () => {
    const fresh = busEtaSeconds(1500, new Date(now).toISOString(), now);
    const old = busEtaSeconds(1500, new Date(now - 40_000).toISOString(), now);
    expect(old).toBeLessThan(fresh);
  });

  it("never goes negative", () => {
    expect(busEtaSeconds(10, new Date(now - 120_000).toISOString(), now)).toBe(0);
  });
});

describe("planTrips", () => {
  const service = MAP_STOPS.find((stop) => stop.lines.length > 0)!.lines[0];
  const stops = stopsForService(service.serviceId);
  const from = place(stops[1]);
  const to = place(stops[Math.min(stops.length - 1, 14)]);

  it("finds a direct plan along a known service", () => {
    const plans = planTrips(from, to);
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.some((plan) => plan.legs[0].code === service.code)).toBe(true);
  });

  it("returns nothing for points that are practically the same", () => {
    expect(planTrips(from, from)).toEqual([]);
  });

  it("estimates a longer trip when no bus is reporting than when one is close", () => {
    const [plan] = planTrips(from, to);
    const blind = estimatePlanTimes(plan, null);
    const close = estimatePlanTimes(plan, { plate: "ZZZZ99", meters: 100 });
    expect(close.waitSeconds).not.toBeNull();
    expect(close.destSeconds).toBeLessThanOrEqual(blind.destSeconds);
  });

  it("tells how long you can wait before leaving", () => {
    const [plan] = planTrips(from, to);
    const walkSeconds = plan.boardWalk / 1.3;
    const far = estimatePlanTimes(plan, { plate: "ZZZZ99", meters: 3000 });
    expect(far.leaveInSeconds).toBeCloseTo((far.waitSeconds ?? 0) - walkSeconds, 5);
    expect(far.leaveInSeconds).toBeGreaterThan(0);
    expect(estimatePlanTimes(plan, null).leaveInSeconds).toBeNull();
  });
});
