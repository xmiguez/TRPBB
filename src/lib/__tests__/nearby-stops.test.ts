import { describe, expect, it } from "vitest";
import { MAP_STOPS, nearbyStops, stopsInBounds } from "../map-stops";

describe("nearbyStops", () => {
  const anchor = MAP_STOPS.find((stop) => stop.lines.length > 0)!;

  it("returns the closest stops first, within range", () => {
    const found = nearbyStops(anchor.lat, anchor.lng, 5, 600);
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].meters).toBeLessThanOrEqual(1);
    expect(found.length).toBeLessThanOrEqual(5);
    for (let i = 1; i < found.length; i += 1) {
      expect(found[i].meters).toBeGreaterThanOrEqual(found[i - 1].meters);
      expect(found[i].meters).toBeLessThanOrEqual(600);
    }
  });

  it("finds nothing far from the network", () => {
    expect(nearbyStops(-33.45, -70.66)).toEqual([]);
  });
});

describe("stopsInBounds", () => {
  it("returns the anchor stop when the box covers it", () => {
    const anchor = MAP_STOPS.find((stop) => stop.lines.length > 0)!;
    const found = stopsInBounds(
      anchor.lat - 0.002,
      anchor.lng - 0.002,
      anchor.lat + 0.002,
      anchor.lng + 0.002
    );
    expect(found.some((stop) => stop.id === anchor.id)).toBe(true);
  });
});
