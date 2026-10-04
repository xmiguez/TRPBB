import { describe, expect, it } from "vitest";
import { MAP_POINT_LABEL, placeFromLatLng } from "../../components/transit/map/helpers";
import { MAP_STOPS } from "../map-stops";
import { reverseLabel } from "../nominatim-label";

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
