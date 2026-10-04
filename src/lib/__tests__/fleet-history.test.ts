import { describe, expect, it } from "vitest";
import { selectPositionRows } from "../fleet-history";
import type { LiveBus } from "../types";

const bus = (plate: string, seenAt: string, extra: Partial<LiveBus> = {}): LiveBus => ({
  plate,
  lat: -36.8,
  lng: -73.05,
  bearing: 0,
  seenAt,
  direction: "I",
  code: "10A",
  ...extra,
});

const onRoute = () => 1234.4;

describe("selectPositionRows", () => {
  const now = Date.parse("2026-10-05T15:00:00Z");

  it("stores a fix with its service and distance along the route", () => {
    const rows = selectPositionRows([bus("AB1234", "2026-10-05T14:59:50Z")], now, new Map(), onRoute);
    expect(rows).toEqual([
      {
        plate: "AB1234",
        service_id: "10A-I",
        lat: -36.8,
        lng: -73.05,
        along_m: 1234,
        seen_at: "2026-10-05T14:59:50.000Z",
      },
    ]);
  });

  it("skips repeats of the same GPS fix and anything stored within the last minute", () => {
    const memory = new Map();
    const first = bus("AB1234", "2026-10-05T14:59:50Z");
    expect(selectPositionRows([first], now, memory, onRoute)).toHaveLength(1);
    expect(selectPositionRows([first], now + 70_000, memory, onRoute)).toHaveLength(0);
    const fresh = bus("AB1234", "2026-10-05T15:00:20Z");
    expect(selectPositionRows([fresh], now + 30_000, memory, onRoute)).toHaveLength(0);
    expect(selectPositionRows([fresh], now + 70_000, memory, onRoute)).toHaveLength(1);
  });

  it("ignores buses it cannot place on their route or that lack a line", () => {
    const rows = selectPositionRows(
      [bus("AA0000", "2026-10-05T14:59:50Z"), bus("BB0000", "2026-10-05T14:59:50Z", { code: undefined })],
      now,
      new Map(),
      (serviceId) => (serviceId === "10A-I" ? null : 10)
    );
    expect(rows).toEqual([]);
  });
});
