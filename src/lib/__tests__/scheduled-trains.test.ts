import { describe, expect, it } from "vitest";
import { metersBetween } from "@/lib/predict-bus";
import { BUS_LINES } from "@/lib/routes";
import { scheduledTrains, stationPassages } from "@/lib/scheduled-trains";

// Lunes 5 de octubre de 2026, 07:00 en Santiago (UTC-3).
const MONDAY_7AM = Date.parse("2026-10-05T07:00:00-03:00");
const L1 = BUS_LINES.find((line) => line.id === "line-L1")!;

describe("itinerario del Biotren", () => {
  it("lista llegada y salida oficiales en Mercado de Talcahuano", () => {
    const mercado = L1.variants[0].landmarks[0].id;
    const first = stationPassages(mercado, Date.parse("2026-10-05T06:00:00-03:00"), 1)[0];
    const fmt = (ms: number | null) =>
      ms == null
        ? null
        : new Intl.DateTimeFormat("es-CL", {
            timeZone: "America/Santiago",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23",
          }).format(ms);
    expect(first.arrivalAt).toBeNull();
    expect(fmt(first.departureAt)).toBe("06:31");
    expect(first.headsign).toBe("Hualqui");
  });

  it("ubica trenes en ruta a las 07:00 de un día de semana", () => {
    const trains = scheduledTrains(L1, MONDAY_7AM);
    expect(trains.length).toBeGreaterThan(0);
    expect(new Set(trains.map((train) => train.direction)).size).toBeGreaterThan(0);
  });

  it("el tren llega al menos 1 minuto antes y sale a la hora oficial", () => {
    const L2 = BUS_LINES.find((line) => line.id === "line-L2")!;
    const variant = L2.variants.find((item) => item.id.endsWith("-I"))!;
    // Tren L2-I de las 06:45: llega y sale de la 3.ª estación a las 06:53 (sin espera oficial).
    const station = variant.landmarks[2].coordinates;
    const distanceAt = (time: string) => {
      const train = scheduledTrains(L2, Date.parse(`2026-10-05T${time}-03:00`)).find(
        (item) => item.plate === "L2-I-06:45"
      )!;
      return metersBetween(train, station);
    };

    expect(distanceAt("06:51:50")).toBeGreaterThan(50);
    expect(distanceAt("06:52:05")).toBeLessThan(15);
    expect(distanceAt("06:52:59")).toBeLessThan(15);
    expect(distanceAt("06:53:40")).toBeGreaterThan(50);
  });

  it("no hay trenes de madrugada", () => {
    expect(scheduledTrains(L1, Date.parse("2026-10-05T03:00:00-03:00"))).toHaveLength(0);
  });
});
