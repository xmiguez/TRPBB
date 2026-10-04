import { describe, expect, it } from "vitest";
import { MAP_STOPS, stopsForService } from "@/lib/map-stops";
import { arrivalsAtStop, formatEta } from "@/lib/stop-eta";
import type { LiveBus } from "@/lib/types";

const now = Date.parse("2026-01-01T12:00:00Z");
const line = MAP_STOPS.find((stop) => stop.lines.length > 0)!.lines[0];
const stops = stopsForService(line.serviceId);
const target = stops[Math.min(10, stops.length - 1)];
const targetStop = MAP_STOPS.find((stop) => stop.id === target.id)!;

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
});

describe("formatEta", () => {
  it("reads naturally", () => {
    expect(formatEta(10)).toBe("llegando");
    expect(formatEta(65)).toBe("1 min");
    expect(formatEta(400)).toBe("7 min");
  });
});
