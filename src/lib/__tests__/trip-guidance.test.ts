import { describe, expect, it } from "vitest";
import { MAP_STOPS, stopsForService } from "@/lib/map-stops";
import { planTrips, type TripLeg, type TripPlace, type TripPlan } from "@/lib/plan-trip";
import type { LiveBus } from "@/lib/types";
import { describeGuide, guideSteps, ridingProgress, advanceGuide, advanceCommittedTrain, initialGuideState } from "@/lib/trip-guidance";

const at = (meters: number) => ({ lat: -36.8 + meters / 110_540, lng: -73 });

function leg(from: number, to: number): TripLeg {
  const path = [];
  for (let m = from; m <= to; m += 50) path.push(at(m));
  return {
    serviceId: "x-I",
    lineId: "x",
    code: "X",
    directionLabel: "",
    headsign: "Centro",
    color: "#000",
    boardName: "Sube",
    alightName: "Baja",
    board: at(from),
    alight: at(to),
    path,
    rideMeters: to - from,
    stopCount: 5,
    boardIndex: 0,
  };
}

const plan = {
  id: "p",
  legs: [leg(300, 2000)],
  walkMeters: 400,
  boardWalk: 300,
  alightWalk: 100,
} as unknown as TripPlan;
const destination: TripPlace = { id: "d", label: "Casa", ...at(2100) };
const fix = (meters: number) => ({ ...at(meters), accuracy: 10 });

describe("advanceGuide", () => {
  it("walks the plan from boarding to arrival and never goes back", () => {
    let state = initialGuideState(plan);
    state = advanceGuide(state, plan, destination, fix(100));
    expect(state.phase).toBe("toBoard");
    state = advanceGuide(state, plan, destination, fix(290));
    expect(state.phase).toBe("waiting");
    state = advanceGuide(state, plan, destination, fix(800));
    expect(state.phase).toBe("riding");
    state = advanceGuide(state, plan, destination, fix(1990));
    expect(state.phase).toBe("toDest");
    state = advanceGuide(state, plan, destination, fix(2095));
    expect(state.phase).toBe("arrived");
    expect(advanceGuide(state, plan, destination, fix(0)).phase).toBe("arrived");
  });

  it("ignores imprecise fixes", () => {
    const state = initialGuideState(plan);
    expect(advanceGuide(state, plan, destination, { ...at(300), accuracy: 500 })).toBe(state);
  });

  it("marks the checklist as it goes", () => {
    const state = { planId: "p", legIndex: 0, phase: "riding" as const };
    const statuses = guideSteps(state, plan, destination).map((step) => step.status);
    expect(statuses).toEqual(["done", "current", "pending"]);
  });
});

const now = Date.parse("2026-01-01T12:00:00Z");
const line = MAP_STOPS.find((stop) => stop.lines.length > 0)!.lines[0];
const stops = stopsForService(line.serviceId);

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

describe("committed Biotren", () => {
  const trainPlan = {
    ...plan,
    legs: [{ ...plan.legs[0], mode: "train" as const, code: "L1", boardName: "Concepción" }],
  };
  const waiting = { planId: "p", legIndex: 0, phase: "waiting" as const };
  const times = { plate: "L1-I-10:12", waitSeconds: 480, leaveInSeconds: 200, destSeconds: 900, reporting: true, computedAt: now };

  it("keeps the departure chosen at the start while the traveller waits at the station", () => {
    const guidance = describeGuide(waiting, trainPlan, destination, fix(300), times, now);
    expect(guidance.title).toMatch(/Espera L1/);
    expect(guidance.detail).toMatch(/Sale en 8 min/);
    expect(guidance.detail).not.toMatch(/siguiente/);
    expect(advanceCommittedTrain(waiting, trainPlan, times, now).phase).toBe("waiting");
  });

  it("boards that same train when its departure time arrives, without looking for a later one", () => {
    const departed = now + 480_000;
    expect(advanceCommittedTrain(waiting, trainPlan, times, departed).phase).toBe("riding");
    expect(advanceCommittedTrain({ ...waiting, phase: "toBoard" }, trainPlan, times, departed).phase).toBe("toBoard");
  });

  it("says this train was missed instead of offering another", () => {
    const missed = { ...times, waitSeconds: 0 };
    const guidance = describeGuide(initialGuideState(trainPlan), trainPlan, destination, fix(0), missed, now);
    expect(guidance.detail).toMatch(/no alcanzas este tren/);
    expect(guidance.detail).not.toMatch(/siguiente/);
  });
});

describe("live guide stops", () => {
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
  const dest: TripPlace = {
    id: `stop:${stops[destIndex].id}`,
    label: stops[destIndex].name,
    lat: stops[destIndex].lat,
    lng: stops[destIndex].lng,
  };
  const boarded = planTrips(origin, dest).find((item) => item.boarded)!;
  const riding = { planId: boarded.id, legIndex: 0, phase: "riding" as const };

  it("follows the live vehicle while riding even without phone GPS", () => {
    expect(boarded).toBeTruthy();
    const guidance = describeGuide(riding, boarded, dest, null, null, now, busAt(stops[2], "MOVE01"));
    expect(guidance.title).toMatch(/Baja/);
    expect(guidance.detail).not.toMatch(/Buscando/);
    expect(guidance.detail).toMatch(/parada/);
  });

  it("ticks checklist stops as the bus advances", () => {
    expect(boarded).toBeTruthy();
    const earlyBus = busAt(stops[2], "MOVE01");
    const laterBus = busAt(stops[Math.min(8, destIndex - 1)], "MOVE01");
    const early = ridingProgress(riding, boarded, null, earlyBus, now);
    const later = ridingProgress(riding, boarded, null, laterBus, now);
    expect(early).toBeTruthy();
    expect(later).toBeTruthy();
    const earlySteps = guideSteps(riding, boarded, dest, early);
    const laterSteps = guideSteps(riding, boarded, dest, later);
    expect(earlySteps.some((step) => step.key.startsWith("stop-"))).toBe(true);
    const earlyDone = earlySteps.filter((step) => step.status === "done").length;
    const laterDone = laterSteps.filter((step) => step.status === "done").length;
    expect(laterDone).toBeGreaterThan(earlyDone);
  });
});
