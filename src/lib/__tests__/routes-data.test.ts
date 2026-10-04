import { describe, expect, it } from "vitest";
import { BUS_LINES } from "@/lib/routes";
import { readTripFromSearch, tripUrl } from "@/lib/trip-url";

describe("packed line data", () => {
  it("decodes every variant into a usable path and stops inside Gran Concepción", () => {
    expect(BUS_LINES.length).toBeGreaterThan(100);
    for (const line of BUS_LINES) {
      for (const variant of line.variants) {
        expect(variant.path.length).toBeGreaterThan(1);
        for (const point of [variant.path[0], variant.path.at(-1)!]) {
          expect(point.lat).toBeGreaterThan(-37.5);
          expect(point.lat).toBeLessThan(-36.4);
          expect(point.lng).toBeGreaterThan(-73.6);
          expect(point.lng).toBeLessThan(-72.7);
        }
        for (const stop of variant.landmarks) {
          expect(stop.name.length).toBeGreaterThan(0);
          expect(Number.isFinite(stop.coordinates.lat)).toBe(true);
        }
      }
    }
  });
});

describe("trip URLs", () => {
  const origin = { id: "a", label: "Las Heras 1750, Concepción", lat: -36.82, lng: -73.04 };
  const destination = { id: "b", label: "Collao 1234", lat: -36.84, lng: -73.02 };
  const here = { pathname: "/", search: "", hash: "" };

  it("round-trips a trip through the query string", () => {
    const url = tripUrl(here, origin, destination);
    const parsed = readTripFromSearch(url.slice(url.indexOf("?")));
    expect(parsed?.origin?.label).toBe(origin.label);
    expect(parsed?.destination?.lat).toBeCloseTo(destination.lat, 5);
  });

  it("drops the parameters when the trip is cleared", () => {
    const url = tripUrl(here, origin, destination);
    const search = url.slice(url.indexOf("?"));
    expect(tripUrl({ ...here, search }, null, null)).toBe("/");
  });

  it("ignores malformed links", () => {
    expect(readTripFromSearch("?desde=abc&hasta=1,2")).toBeNull();
    expect(readTripFromSearch("?desde=99,0,Mars")).toBeNull();
  });
});
