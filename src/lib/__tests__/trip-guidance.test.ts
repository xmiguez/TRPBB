import { describe, expect, it } from "vitest";
import type { TripLeg, TripPlace, TripPlan } from "@/lib/plan-trip";
import { advanceGuide, guideSteps, initialGuideState } from "@/lib/trip-guidance";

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
