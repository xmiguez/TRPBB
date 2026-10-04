import { describe, expect, it } from "vitest";
import { MAP_STOPS, stopsForService } from "../map-stops";
import { dueAlerts, type ArrivalWatch } from "../watch-alerts";
import type { LiveBus } from "../types";

const service = MAP_STOPS.flatMap((stop) => stop.lines).find(
  (line) => stopsForService(line.serviceId).length > 20
)!;
const stops = stopsForService(service.serviceId);
const target = stops[12];

const busAt = (stop: { lat: number; lng: number }): LiveBus => ({
  plate: "ZZ9999",
  lat: stop.lat,
  lng: stop.lng,
  bearing: 0,
  seenAt: new Date().toISOString(),
  direction: service.direction,
  code: service.code,
});

const watch = (seconds: number, stopId = target.id): ArrivalWatch => ({
  id: "w1",
  user_id: "u1",
  service_id: service.serviceId,
  stop_id: stopId,
  notify_within_s: seconds,
});

describe("dueAlerts", () => {
  it("fires when a bus is within the requested time", () => {
    const alerts = dueAlerts([watch(180)], () => [busAt(stops[11])]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0].title).toContain(service.code);
    expect(alerts[0].url).toBe(`/?stop=${encodeURIComponent(target.id)}`);
  });

  it("stays quiet while the bus is far away or absent", () => {
    expect(dueAlerts([watch(60)], () => [busAt(stops[0])])).toEqual([]);
    expect(dueAlerts([watch(180)], () => [])).toEqual([]);
  });

  it("ignores watches for unknown stops", () => {
    expect(dueAlerts([watch(180, "NOPE")], () => [busAt(stops[11])])).toEqual([]);
  });
});
