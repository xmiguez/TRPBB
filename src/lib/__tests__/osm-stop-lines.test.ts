import { describe, expect, it } from "vitest";
import { findStop, orderedStopsOfService } from "@/lib/map-stops";
import { planTrips, type TripPlace } from "@/lib/plan-trip";
import { arrivalsAtStop } from "@/lib/stop-eta";
import { locateOnPath, pointAlongPath } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";
import type { LiveBus } from "@/lib/types";

describe("paradero Lientur - Los Carrera (OSM)", () => {
  const stop = findStop("osm-2412549909")!;

  it("lista las líneas cuyo trazado pasa por ahí, no las de otra calle", () => {
    const codes = stop.lines.map((line) => line.serviceId);
    expect(codes).toContain("30Z-I");
    expect(codes).toContain("30M-I");
    // Pasan por Lientur esq. Freire, no por Los Carrera.
    expect(codes).not.toContain("70H-R");
    expect(codes).not.toContain("90J-R");
  });

  it("calcula la llegada de un bus sobre el trazado", () => {
    const line = stop.lines.find((item) => item.serviceId === "30Z-I")!;
    const path = pathIndexForService("30Z-I")!;
    const target = pointAlongPath(path, 0).point;
    expect(target).toBeTruthy();

    // Un bus 300 m antes del paradero sobre el mismo recorrido.
    const along = locateOnPath(path, stop).along;
    const behind = pointAlongPath(path, Math.max(0, along - 300)).point;
    const bus: LiveBus = {
      plate: "TEST01",
      lat: behind.lat,
      lng: behind.lng,
      bearing: 0,
      seenAt: new Date().toISOString(),
      direction: "I",
      code: "30Z",
      estimated: true,
    };
    const [first] = arrivalsAtStop(line, stop, [bus]);
    expect(first).toBeDefined();
    expect(first.meters).toBeGreaterThan(200);
    expect(first.meters).toBeLessThan(450);
  });

  it("entra en la secuencia del recorrido para planificar y bajar ahí", () => {
    const sequence = orderedStopsOfService("30Z-I");
    const seq = sequence.findIndex((item) => item.id === stop.id);
    expect(seq).toBeGreaterThan(0);
    const origin: TripPlace = {
      id: `stop:${sequence[Math.max(0, seq - 4)].id}`,
      label: sequence[Math.max(0, seq - 4)].name,
      lat: sequence[Math.max(0, seq - 4)].lat,
      lng: sequence[Math.max(0, seq - 4)].lng,
    };
    const destination: TripPlace = {
      id: `stop:${stop.id}`,
      label: stop.name,
      lat: stop.lat,
      lng: stop.lng,
    };
    const riding = planTrips(origin, destination).find((plan) => plan.legs[0].serviceId === "30Z-I");
    expect(riding).toBeDefined();
    expect(riding!.alightWalk).toBeLessThan(80);
    expect(riding!.legs[0].alightName).toContain("Lientur");
  });
});
