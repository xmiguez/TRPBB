import { describe, expect, it } from "vitest";
import {
  MAP_POINT_LABEL,
  isGpsPlace,
  placeFromGps,
  placeFromLatLng,
  placeFromVehicle,
  visibleCenterShift,
  visibleFitPadding,
} from "../../components/transit/map/helpers";
import { MAP_STOPS } from "../map-stops";
import { reverseLabel } from "../nominatim-label";
import type { LiveBus } from "../types";

describe("placeFromLatLng", () => {
  it("keeps the exact spot that was tapped, even right next to a stop", () => {
    const stop = MAP_STOPS[0];
    const place = placeFromLatLng(stop.lat + 0.00005, stop.lng);
    expect(place.id.startsWith("point:")).toBe(true);
    expect(place.lat).toBeCloseTo(stop.lat + 0.00005, 8);
    expect(place.label).toBe(MAP_POINT_LABEL);
  });

  it("becomes the stop only when the stop itself is chosen", () => {
    const stop = MAP_STOPS[0];
    const place = placeFromLatLng(stop.lat, stop.lng, stop);
    expect(place).toMatchObject({ id: `stop:${stop.id}`, label: stop.name, lat: stop.lat, lng: stop.lng });
  });
});

describe("placeFromGps", () => {
  it("labels the current fix as Mi ubicación", () => {
    expect(placeFromGps({ lat: -36.82712, lng: -73.05034 })).toMatchObject({
      id: "geo:-36.82712,-73.05034",
      label: "Mi ubicación",
      lat: -36.82712,
      lng: -73.05034,
    });
    expect(isGpsPlace(placeFromGps({ lat: -36.82712, lng: -73.05034 }))).toBe(true);
    expect(isGpsPlace(placeFromLatLng(-36.82, -73.04))).toBe(false);
  });
});

describe("placeFromVehicle", () => {
  const bus: LiveBus = {
    plate: "ABCD12",
    lat: -36.82,
    lng: -73.04,
    bearing: 90,
    seenAt: "2026-10-07T12:00:00Z",
    direction: "I",
    code: "80",
  };

  it("uses a selected bus as a named origin on its service", () => {
    expect(placeFromVehicle(bus)).toMatchObject({
      id: "bus:ABCD12",
      label: "Micro 80 · ABCD12",
      kind: "bus",
      serviceId: "80-I",
      plate: "ABCD12",
    });
  });

  it("labels a scheduled train by its departure", () => {
    const train: LiveBus = {
      ...bus,
      plate: "L1-I-07:15",
      code: "L1",
      estimated: true,
    };
    expect(placeFromVehicle(train)).toMatchObject({
      id: "train:L1-I-07:15",
      label: "Tren L1 · 07:15",
      kind: "train",
      serviceId: "L1-I",
    });
  });
});

describe("visibleCenterShift", () => {
  it("moves the aim up by half the sheet so the view sits above Líneas/Ir", () => {
    expect(visibleCenterShift({ x: 390, y: 844 }, { bottom: 400, left: 0 })).toEqual({
      x: 0,
      y: 200,
    });
  });

  it("moves the aim right by half the side panel on desktop", () => {
    expect(visibleCenterShift({ x: 1280, y: 800 }, { bottom: 0, left: 364 })).toEqual({
      x: -182,
      y: 0,
    });
  });

  it("pads fitBounds by the full sheet, not only half of it", () => {
    expect(visibleFitPadding({ x: 390, y: 844 }, { bottom: 400, left: 0 })).toEqual({
      top: 56,
      right: 40,
      bottom: 440,
      left: 40,
    });
  });
});

describe("reverseLabel", () => {
  const point = { lat: -36.8270, lng: -73.0503 };
  const result = (lat: number, lng: number) => ({
    lat: String(lat),
    lon: String(lng),
    address: { road: "Las Heras", house_number: "1750", suburb: "Centro", city: "Concepción" },
  });

  it("includes the house number when the building is right there", () => {
    expect(reverseLabel(result(point.lat + 0.0001, point.lng), point)).toBe("Las Heras 1750, Centro, Concepción");
  });

  it("falls back to the street when the building is far from the tapped spot", () => {
    expect(reverseLabel(result(point.lat + 0.001, point.lng), point)).toBe("Las Heras, Centro, Concepción");
  });

  it("gives up when the reverse lookup knows nothing about the area", () => {
    expect(reverseLabel({ lat: "1", lon: "1", address: {} }, point)).toBeNull();
  });
});
