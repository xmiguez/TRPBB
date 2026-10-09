import { describe, expect, it } from "vitest";
import { placeFromVehicle } from "@/components/transit/map/helpers";
import { stopsAlongVariant } from "@/lib/map-stops";
import { planTrips } from "@/lib/plan-trip";
import { BUS_LINES } from "@/lib/routes";
import { scheduledTrains } from "@/lib/scheduled-trains";
import { liveRideProgress, progressByPlate } from "@/lib/stop-eta";
import { guideSteps, ridingProgress } from "@/lib/trip-guidance";

const MONDAY_10AM = Date.parse("2026-10-05T10:00:00-03:00");

describe("estado de estaciones a bordo del Biotren", () => {
  it("marca las estaciones ya pasadas y la próxima, como una micro seguida", () => {
    const L1 = BUS_LINES.find((line) => line.id === "line-L1")!;
    const train = scheduledTrains(L1, MONDAY_10AM)[0];
    const variant = L1.variants.find((entry) => entry.id.endsWith(`-${train.direction}`))!;
    const stops = stopsAlongVariant(variant.id, variant.landmarks);
    const byPlate = progressByPlate(
      variant.id,
      stops.map((stop) => ({
        id: stop.id,
        lat: stop.coordinates.lat,
        lng: stop.coordinates.lng,
      })),
      [train],
      MONDAY_10AM
    );
    const progress = byPlate[train.plate];
    expect(progress).toBeTruthy();
    expect(progress!.some((item) => item.state === "passed")).toBe(true);
    expect(progress!.some((item) => item.state === "next" || item.state === "arriving")).toBe(true);
    expect(progress!.find((item) => item.state === "next" || item.state === "arriving")?.label).toBeTruthy();
  });

  it("lista el estado de cada estación en un viaje que ya va a bordo", () => {
    const L1 = BUS_LINES.find((line) => line.id === "line-L1")!;
    const train = scheduledTrains(L1, MONDAY_10AM)[0];
    const variant = L1.variants.find((entry) => entry.id === `${train.code}-${train.direction}`)!;
    const last = variant.landmarks.at(-1)!;
    const plan = planTrips(
      placeFromVehicle(train),
      {
        id: `stop:${last.id}`,
        label: last.name,
        lat: last.coordinates.lat,
        lng: last.coordinates.lng,
      },
      MONDAY_10AM
    ).find((item) => item.boarded && item.legs[0].serviceId === variant.id);
    expect(plan).toBeTruthy();
    const riding = { planId: plan!.id, legIndex: 0, phase: "riding" as const };
    const progress = ridingProgress(riding, plan!, null, train, MONDAY_10AM);
    const live = liveRideProgress(plan!, train, MONDAY_10AM);
    expect(progress).toBeTruthy();
    expect(live?.nextName).toBeTruthy();
    const steps = guideSteps(
      riding,
      plan!,
      { id: "d", label: last.name, lat: last.coordinates.lat, lng: last.coordinates.lng },
      progress
    );
    const stations = steps.filter((step) => step.key.startsWith("stop-"));
    expect(stations.length).toBeGreaterThan(1);
    expect(stations.some((step) => step.status === "current")).toBe(true);
    expect(stations.some((step) => step.status === "pending")).toBe(true);
  });
});
