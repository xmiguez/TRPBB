import { describe, expect, it } from "vitest";
import { MAP_STOPS, stopsForService } from "@/lib/map-stops";
import { metersBetween } from "@/lib/predict-bus";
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

  it("finds direct plans between two stops of a known service", () => {
    const plans = planTrips(from, to);
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.some((plan) => plan.legs.length === 1)).toBe(true);
  });

  it("also offers lines that only pass near a stop", () => {
    const plans = planTrips(from, to);
    const serving = new Set(plans.filter((plan) => plan.boardWalk === 0).map((plan) => plan.legs[0].code));
    expect(plans.some((plan) => plan.boardWalk > 0 && !serving.has(plan.legs[0].code))).toBe(true);
  });

  it("keeps transfers next to direct options without repeating their lines", () => {
    const started = performance.now();
    const plans = planTrips(from, to);
    expect(performance.now() - started).toBeLessThan(1500);
    const directCodes = new Set(plans.filter((plan) => plan.legs.length === 1).map((plan) => plan.legs[0].code));
    for (const plan of plans.filter((item) => item.legs.length > 1)) {
      expect(plan.legs.some((leg) => directCodes.has(leg.code))).toBe(false);
    }
    expect(new Set(plans.map((plan) => plan.id)).size).toBe(plans.length);
  });

  it("boards at the stop on the corner instead of walking ahead along the same line", () => {
    // A traveler on Los Carrera esq. Lientur: line 32G stops right there, and again 410 m ahead.
    const origin: TripPlace = { id: "point:a", label: "A", lat: -36.81775, lng: -73.03819 };
    const destination: TripPlace = { id: "point:b", label: "B", lat: -36.7394, lng: -72.9975 };
    const direct = planTrips(origin, destination).filter((plan) => plan.legs.length === 1);
    const line = direct.find((plan) => plan.legs[0].code === "32G");
    expect(line).toBeDefined();
    expect(line!.boardWalk).toBeLessThan(60);
    expect(line!.legs[0].boardName).toContain("Lientur");
    const sister = direct.find((plan) => plan.legs[0].code === "30B");
    expect(sister?.boardWalk).toBeLessThan(60);
  });

  // No line serves this pair directly, so the planner has to combine two of them.
  const changeFrom: TripPlace = { id: "point:c1", label: "C1", lat: -36.84163, lng: -73.10703 };
  const changeTo: TripPlace = { id: "point:c2", label: "C2", lat: -36.78033, lng: -73.04794 };

  it("offers every line that serves a trip, not just the first few", () => {
    // Plaza Independencia to Penco: more than eight lines run it, and 30C is one of them.
    const origin: TripPlace = { id: "point:o", label: "Centro", lat: -36.827, lng: -73.0503 };
    const destination: TripPlace = { id: "point:d", label: "Penco", lat: -36.741, lng: -72.9965 };
    const codes = new Set(
      planTrips(origin, destination)
        .filter((plan) => plan.legs.length === 1)
        .map((plan) => plan.legs[0].code)
    );
    for (const code of ["30C", "32K", "17M", "411", "30B", "32G"]) expect(codes).toContain(code);
  });

  it("changes lines at intermediate stops, walking a little between them if needed", () => {
    const transfers = planTrips(changeFrom, changeTo).filter((plan) => plan.legs.length > 1);
    expect(transfers.length).toBeGreaterThan(0);
    for (const plan of transfers) {
      const [first, second] = plan.legs;
      const gap = metersBetween(first.alight, second.board);
      expect(plan.transferWalk ?? 0).toBeLessThanOrEqual(150);
      expect(Math.abs(gap - (plan.transferWalk ?? 0))).toBeLessThan(2);
      expect(plan.walkMeters).toBe(plan.boardWalk + (plan.transferWalk ?? 0) + plan.alightWalk);
    }
  });

  it("counts the walk between change stops in the trip time", () => {
    const plan = planTrips(changeFrom, changeTo).find((item) => item.legs.length > 1)!;
    const without = estimatePlanTimes({ ...plan, transferWalk: 0 }, null);
    const walking = estimatePlanTimes({ ...plan, transferWalk: 130 }, null);
    expect(walking.destSeconds - without.destSeconds).toBeCloseTo(100, 0);
  });

  it("lists the quickest trips first and keeps them in the cut", () => {
    const plans = planTrips(from, to);
    const seconds = plans.map((plan) => estimatePlanTimes(plan, null).destSeconds);
    const quickest = Math.min(...seconds);
    expect(seconds[0]).toBeLessThanOrEqual(quickest * 1.25);
    expect(seconds.slice(0, 3).some((value) => value <= quickest * 1.05)).toBe(true);
  });

  it("returns nothing for points that are practically the same", () => {
    expect(planTrips(from, from)).toEqual([]);
  });

  it("estimates a longer trip when no bus is reporting than when one is close", () => {
    const plan = planTrips(from, to)
      .filter((item) => item.legs.length === 1)
      .reduce((best, item) => (item.boardWalk < best.boardWalk ? item : best));
    const blind = estimatePlanTimes(plan, null);
    const reachable = Math.ceil((plan.boardWalk / 1.3) * 5.5) + 50;
    const close = estimatePlanTimes(plan, { plate: "ZZZZ99", meters: reachable });
    expect(close.waitSeconds).not.toBeNull();
    expect(close.reporting).toBe(true);
    expect(close.destSeconds).toBeLessThanOrEqual(blind.destSeconds);
  });

  it("skips buses you cannot reach in time and takes the next one", () => {
    const plan = planTrips(from, to).find((item) => item.boardWalk >= 150)!;
    const walk = plan.boardWalk / 1.3;
    const gone = { plate: "GONE01", meters: 20 };
    const next = { plate: "NEXT02", meters: Math.ceil(walk * 5.5) + 1500 };

    const skipped = estimatePlanTimes(plan, [gone, next]);
    expect(skipped.plate).toBe("NEXT02");
    expect(skipped.reporting).toBe(true);

    const missed = estimatePlanTimes(plan, [gone]);
    expect(missed.plate).toBeNull();
    expect(missed.reporting).toBe(false);
  });

  it("is not reporting for a transfer whose second bus has already gone by", () => {
    const plan = planTrips(changeFrom, changeTo).find((item) => item.legs.length > 1)!;
    const ahead = { plate: "AHEAD1", meters: 20 };
    const firstBus = { plate: "FIRST1", meters: Math.ceil((plan.boardWalk / 1.3) * 5.5) + 200 };
    expect(estimatePlanTimes(plan, firstBus, ahead).reporting).toBe(false);
    const later = { plate: "LATER1", meters: 40_000 };
    expect(estimatePlanTimes(plan, firstBus, [ahead, later]).reporting).toBe(true);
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
