import type { Marker } from "mapbox-gl";
import type { RefObject } from "react";
import { describe, expect, it } from "vitest";
import {
  advanceBusGlider,
  busGlideOrigin,
  createBusGlider,
  setVehicleViewBearing,
  vehicleScreenHeading,
} from "@/components/transit/map/bus-glide";
import { buildPathIndex, pointAlongPath, type PredictedBus } from "@/lib/predict-bus";

const points = Array.from({ length: 31 }, (_, index) => ({
  lat: -36.8,
  lng: -73.1 + index * 0.001,
}));
const path = buildPathIndex(points)!;
const start = pointAlongPath(path, 0).point;

function bus(plate: string, along: number): PredictedBus {
  const point = pointAlongPath(path, 0).point;
  return {
    plate,
    lat: point.lat,
    lng: point.lng,
    bearing: 90,
    direction: "I",
    seenAt: new Date(0).toISOString(),
    glide: { path, along, fixAlong: 0, speed: 12 },
  };
}

function marker() {
  const paints: Array<[number, number]> = [];
  const fake = {
    setLngLat(lngLat: [number, number]) {
      paints.push(lngLat);
    },
    getElement() {
      return { querySelector: () => null };
    },
  } as unknown as Marker;
  const ref = { current: fake } as RefObject<Marker | null>;
  return { paints, ref };
}

describe("bus glide through a camera zoom", () => {
  it("keeps integrating while the marker is not written, then paints that position", () => {
    const plate = `GPS-${Date.now()}`;
    const { paints, ref } = marker();
    const glider = createBusGlider(ref, bus(plate, 400));
    const origin = { ...glider.shown };

    advanceBusGlider(glider, 1, false);

    expect(glider.shown.lng).toBeGreaterThan(origin.lng);
    expect(paints).toHaveLength(0);

    const kept = { ...glider.shown };
    advanceBusGlider(glider, 0, true);

    expect(paints).toHaveLength(1);
    expect(paints[0][0]).toBeCloseTo(kept.lng, 8);
    expect(paints[0][1]).toBeCloseTo(kept.lat, 8);
    expect(glider.shown).toEqual(kept);
  });

  it("resumes a remounted bus from the position it already reached", () => {
    const plate = `KEEP-${Date.now()}`;
    const first = marker();
    const glider = createBusGlider(first.ref, bus(plate, 500));
    advanceBusGlider(glider, 1, false);
    const reached = { ...glider.shown };

    const raw = bus(plate, 500);
    expect(busGlideOrigin(raw)).toEqual(reached);

    const again = createBusGlider(marker().ref, raw);
    expect(again.shown).toEqual(reached);
    expect(again.shown).not.toEqual(start);
  });
});

describe("vehicle heading against a rotated map", () => {
  it("subtracts the map bearing so the icon stays aligned with the route", () => {
    expect(vehicleScreenHeading(90, 0)).toBe(90);
    expect(vehicleScreenHeading(90, 90)).toBe(0);
    expect(vehicleScreenHeading(0, 90)).toBe(-90);
  });

  it("turns a train that has no path glide toward its new bearing", () => {
    const plate = `TRN-${Date.now()}`;
    const rotor = { style: { transform: "" } };
    const fake = {
      setLngLat() {},
      getElement() {
        return { querySelector: () => rotor };
      },
    } as unknown as Marker;
    const sitting = { ...bus(plate, 0), glide: undefined, bearing: 0 };
    const glider = createBusGlider({ current: fake } as RefObject<Marker | null>, sitting);
    glider.target = { ...sitting, bearing: 90 };
    advanceBusGlider(glider, 1, true);
    expect(glider.turn.value).toBeGreaterThan(70);
    expect(glider.turn.value).toBeLessThan(100);
    setVehicleViewBearing(0);
  });

  it("paints the route heading relative to the current map bearing", () => {
    const plate = `ROT-${Date.now()}`;
    const rotor = { style: { transform: "" } };
    const fake = {
      setLngLat() {},
      getElement() {
        return { querySelector: () => rotor };
      },
    } as unknown as Marker;
    const glider = createBusGlider({ current: fake }, bus(plate, 80));
    setVehicleViewBearing(90);
    advanceBusGlider(glider, 0.4, true);
    const painted = Number(rotor.style.transform.replace(/[^\d.-]/g, ""));
    expect(painted).toBeCloseTo(vehicleScreenHeading(glider.turn.value, 90), 5);
    setVehicleViewBearing(0);
  });
});
