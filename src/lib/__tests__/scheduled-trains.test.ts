import { describe, expect, it } from "vitest";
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

  it("no hay trenes de madrugada", () => {
    expect(scheduledTrains(L1, Date.parse("2026-10-05T03:00:00-03:00"))).toHaveLength(0);
  });
});
