import { describe, expect, it } from "vitest";
import { MAP_STOPS, stopsForService } from "@/lib/map-stops";
import { BUS_LINES } from "@/lib/routes";
import { approachingBusesAtStop, arrivalsAtStop, busesAroundStop, formatEta, liveRideProgress, marksAtStop, progressAtStops, progressByPlate } from "@/lib/stop-eta";
import { planTrips, type TripPlace } from "@/lib/plan-trip";
import type { LiveBus } from "@/lib/types";

const now = Date.parse("2026-01-01T12:00:00Z");
const line = MAP_STOPS.find((stop) => stop.lines.length > 0)!.lines[0];
const stops = stopsForService(line.serviceId);
const target = stops[Math.min(10, stops.length - 1)];
const targetStop = MAP_STOPS.find((stop) => stop.id === target.id)!;
const points = stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng }));

function busAt(stop: { lat: number; lng: number }, plate: string): LiveBus {
  return {
    plate,
    lat: stop.lat,
    lng: stop.lng,
    bearing: 0,
    direction: line.direction,
    seenAt: new Date(now).toISOString(),
  };
}

describe("arrivalsAtStop", () => {
  it("lists buses that have not reached the stop, nearest first", () => {
    const far = busAt(stops[2], "FAR001");
    const near = busAt(stops[8], "NEAR01");
    const result = arrivalsAtStop(line, targetStop, [far, near], now);
    expect(result.map((item) => item.plate)).toEqual(["NEAR01", "FAR001"]);
    expect(result[0].seconds).toBeLessThan(result[1].seconds);
  });

  it("ignores buses that already went past", () => {
    const past = busAt(stops[Math.min(12, stops.length - 1)], "PAST01");
    if (stops.length > 12) {
      expect(arrivalsAtStop(line, targetStop, [past], now)).toEqual([]);
    }
  });

  it("uses the map projection, so a stale GPS is closer than a fresh one", () => {
    const fresh = busAt(stops[2], "FRESH1");
    const stale = { ...busAt(stops[2], "STALE1"), seenAt: new Date(now - 40_000).toISOString() };
    const freshEta = arrivalsAtStop(line, targetStop, [fresh], now)[0];
    const staleEta = arrivalsAtStop(line, targetStop, [stale], now)[0];
    expect(freshEta).toBeDefined();
    expect(staleEta).toBeDefined();
    expect(staleEta.seconds).toBeLessThan(freshEta.seconds);
    expect(staleEta.meters).toBeLessThan(freshEta.meters);
  });

  it("says llegando once the projected bus is on the stop", () => {
    const here = { ...busAt(target, "HERE01"), estimated: true };
    const arrival = arrivalsAtStop(line, targetStop, [here], now)[0];
    expect(arrival).toBeDefined();
    expect(formatEta(arrival.seconds)).toBe("llegando");
  });

  it("keeps a fresh GPS at the stop as llegando, even if the projection is a bit ahead", () => {
    const here = busAt(target, "HERE02");
    const arrival = arrivalsAtStop(line, targetStop, [here], now)[0];
    expect(arrival).toBeDefined();
    expect(formatEta(arrival.seconds)).toBe("llegando");
  });

  it("stops saying llegando after the projected bus has passed", () => {
    const passed = { ...busAt(target, "PASS01"), seenAt: new Date(now - 40_000).toISOString() };
    expect(arrivalsAtStop(line, targetStop, [passed], now)).toEqual([]);
  });
});

describe("approachingBusesAtStop", () => {
  it("returns live buses still heading to the stop, with line color and code", () => {
    const far = busAt(stops[2], "FAR001");
    const near = busAt(stops[8], "NEAR01");
    const found = approachingBusesAtStop(
      targetStop,
      { [line.serviceId]: [far, near] },
      now
    );
    expect(found.map((bus) => bus.plate)).toEqual(["NEAR01", "FAR001"]);
    expect(found[0]?.code).toBe(line.code);
    expect(found[0]?.color).toBe(line.color);
  });
});

describe("busesAroundStop", () => {
  it("keeps a bus on the map after it has passed the stop", () => {
    const passed = { ...busAt(target, "PASS01"), seenAt: new Date(now - 40_000).toISOString() };
    const around = busesAroundStop(targetStop, { [line.serviceId]: [passed] }, now);
    expect(around.map((bus) => bus.plate)).toEqual(["PASS01"]);
    expect(arrivalsAtStop(line, targetStop, [passed], now)).toEqual([]);
  });
});

describe("formatEta", () => {
  it("reads naturally", () => {
    expect(formatEta(10)).toBe("llegando");
    expect(formatEta(65)).toBe("1 min");
    expect(formatEta(400)).toBe("7 min");
  });
});

describe("progressAtStops", () => {
  it("ticks stops already behind the bus and labels the next one", () => {
    const bus = busAt(stops[8], "RWTK95");
    const progress = progressAtStops(line.serviceId, points, bus, now);
    expect(progress).not.toBeNull();
    const passed = progress!.filter((item) => item.state === "passed");
    expect(passed.length).toBeGreaterThan(0);
    expect(progress![0].state).toBe("passed");
    const current = progress!.find((item) => item.state === "next" || item.state === "arriving");
    expect(current).toBeDefined();
    expect(current!.label).toBeTruthy();
    const currentIndex = progress!.indexOf(current!);
    expect(progress!.slice(0, currentIndex).every((item) => item.state === "passed")).toBe(true);
  });

  it("says llegando when the bus is on that stop", () => {
    const bus = { ...busAt(stops[8], "HERE01"), estimated: true };
    const progress = progressAtStops(line.serviceId, [points[8]], bus, now);
    expect(progress?.[0].state).toBe("arriving");
    expect(progress?.[0].label).toBe("llegando");
  });

  it("ticks stops with the projected bus, not the stale GPS", () => {
    const fresh = busAt(stops[8], "FRESH1");
    const stale = { ...busAt(stops[8], "STALE1"), seenAt: new Date(now - 40_000).toISOString() };
    const freshProgress = progressAtStops(line.serviceId, points, fresh, now);
    const staleProgress = progressAtStops(line.serviceId, points, stale, now);
    expect(freshProgress).not.toBeNull();
    expect(staleProgress).not.toBeNull();
    const freshPassed = freshProgress!.filter((item) => item.state === "passed").length;
    const stalePassed = staleProgress!.filter((item) => item.state === "passed").length;
    expect(stalePassed).toBeGreaterThan(freshPassed);
  });

  it("does not mark the list when the bus is off the route", () => {
    const bus = busAt({ lat: -33.45, lng: -70.66 }, "AWAY01");
    expect(progressAtStops(line.serviceId, points.slice(0, 6), bus, now)).toBeNull();
  });

  it("does not tick the whole 42U list when the bus is still at the start", () => {
    const variant = BUS_LINES.find((item) => item.code === "42U")!.variants[0];
    const landmarks = variant.landmarks.map((stop) => ({
      id: stop.id,
      lat: stop.coordinates.lat,
      lng: stop.coordinates.lng,
    }));
    const bus = busAt(landmarks[0], "CGXR99");
    const progress = progressAtStops(variant.id, landmarks, bus, now);
    expect(progress).not.toBeNull();
    expect(progress!.at(-1)?.state).not.toBe("passed");
    const current = progress!.find((item) => item.state === "next" || item.state === "arriving");
    expect(current).toBeDefined();
    expect(progress!.filter((item) => item.state === "passed").length).toBeLessThan(progress!.length / 2);
  });

  it("keeps a separate progress for each plate", () => {
    const behind = { ...busAt(stops[2], "BEHIND"), estimated: true };
    const ahead = { ...busAt(stops[8], "AHEAD1"), estimated: true };
    const byPlate = progressByPlate(line.serviceId, points, [behind, ahead], now);
    const behindPassed = byPlate.BEHIND.filter((item) => item.state === "passed").length;
    const aheadPassed = byPlate.AHEAD1.filter((item) => item.state === "passed").length;
    expect(aheadPassed).toBeGreaterThan(behindPassed);
    const atEarlyStop = marksAtStop(byPlate, 0, "AHEAD1");
    expect(atEarlyStop.map((item) => item.plate)).toEqual(["AHEAD1"]);
    expect(atEarlyStop[0].mark.state).toBe("passed");
    const later = Math.min(8, points.length - 1);
    const atLaterStop = marksAtStop(byPlate, later, "AHEAD1");
    expect(atLaterStop.map((item) => item.plate)).toEqual(["AHEAD1"]);
    expect(atLaterStop[0].mark.state).not.toBe("passed");
  });
});

describe("liveRideProgress", () => {
  it("moves the next stop forward as the bus advances on a boarded plan", () => {
    const destIndex = Math.min(stops.length - 1, 14);
    const origin: TripPlace = {
      id: "bus:MOVE01",
      label: "Micro MOVE01",
      lat: stops[2].lat,
      lng: stops[2].lng,
      kind: "bus",
      serviceId: line.serviceId,
      plate: "MOVE01",
    };
    const destination: TripPlace = {
      id: `stop:${stops[destIndex].id}`,
      label: stops[destIndex].name,
      lat: stops[destIndex].lat,
      lng: stops[destIndex].lng,
    };
    const plan = planTrips(origin, destination).find((item) => item.boarded);
    expect(plan).toBeTruthy();
    const early = liveRideProgress(plan!, busAt(stops[2], "MOVE01"), now);
    const later = liveRideProgress(plan!, busAt(stops[Math.min(8, destIndex - 1)], "MOVE01"), now);
    expect(early).toBeTruthy();
    expect(later).toBeTruthy();
    expect(later!.remaining).toBeLessThan(early!.remaining);
    expect(later!.stopCount).toBeLessThan(early!.stopCount);
  });
});
