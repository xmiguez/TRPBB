import { describe, expect, it } from "vitest";
import { midpointOf, parseFootRoute, straightWalk, walkKey } from "@/lib/walk-route";

const from = { lat: -36.827, lng: -73.0503 };
const to = { lat: -36.831, lng: -73.042 };

describe("walk route", () => {
  it("anchors the router geometry on the exact origin and destination", () => {
    const route = parseFootRoute(
      { routes: [{ geometry: { coordinates: [[-73.05, -36.8272], [-73.044, -36.83]] } }] },
      from,
      to
    );
    expect(route?.points).toHaveLength(4);
    expect(route?.points[0]).toEqual(from);
    expect(route?.points[3]).toEqual(to);
    expect(route?.meters).toBeGreaterThan(600);
  });

  it("rejects answers without a usable geometry", () => {
    expect(parseFootRoute({ routes: [] }, from, to)).toBeNull();
    expect(parseFootRoute({ routes: [{ geometry: { coordinates: [[1, "x"], [2, 3]] } }] }, from, to)).toBeNull();
    expect(parseFootRoute(null, from, to)).toBeNull();
  });

  it("falls back to a straight line between both ends", () => {
    const straight = straightWalk(from, to);
    expect(straight.points).toEqual([from, to]);
    expect(straight.meters).toBeGreaterThan(500);
  });

  it("finds the halfway point of an uneven path", () => {
    const corner = { lat: from.lat, lng: to.lng };
    const mid = midpointOf([from, corner, to]);
    expect(mid.lat).toBeCloseTo(from.lat, 4);
    expect(mid.lng).toBeGreaterThan(from.lng);
  });

  it("keys a segment by its rounded ends", () => {
    expect(walkKey(from, to)).toBe("-36.82700,-73.05030>-36.83100,-73.04200");
  });
});
