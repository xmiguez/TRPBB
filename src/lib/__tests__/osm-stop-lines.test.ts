import { describe, expect, it } from "vitest";
import { findStop } from "@/lib/map-stops";
import { arrivalsAtStop } from "@/lib/stop-eta";
import { pointAlongPath } from "@/lib/predict-bus";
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
    let along = 0;
    for (let meters = 0; meters < path.length; meters += 25) {
      const point = pointAlongPath(path, meters).point;
      if (Math.hypot(point.lat - stop.lat, point.lng - stop.lng) < 0.00012) {
        along = meters;
        break;
      }
    }
    const behind = pointAlongPath(path, Math.max(0, along - 300)).point;
    const bus: LiveBus = {
      plate: "TEST01",
      lat: behind.lat,
      lng: behind.lng,
      bearing: 0,
      seenAt: new Date().toISOString(),
      direction: "I",
      code: "30Z",
    };
    const [first] = arrivalsAtStop(line, stop, [bus]);
    expect(first).toBeDefined();
    expect(first.meters).toBeGreaterThan(200);
    expect(first.meters).toBeLessThan(450);
  });
});
