import { describe, expect, it } from "vitest";
import { placeFromVehicle } from "@/components/transit/map/helpers";
import { estimatePlanTimes, planTrips, searchStops, type TripPlace } from "@/lib/plan-trip";
import { metersBetween } from "@/lib/predict-bus";
import { BUS_LINES } from "@/lib/routes";
import { scheduledTrains } from "@/lib/scheduled-trains";

const MONDAY_10AM = Date.parse("2026-10-05T10:00:00-03:00");

function station(name: string): TripPlace {
  const found = searchStops(name).find((place) => place.label.startsWith("Estación"));
  if (!found) throw new Error(`Sin estación ${name}`);
  return found;
}

describe("planificador con Biotren", () => {
  it("encuentra las estaciones por nombre", () => {
    expect(searchStops("Hualqui").some((place) => place.label === "Estación Hualqui")).toBe(true);
  });

  it("propone un viaje directo en tren entre Hualqui y Mercado de Talcahuano", () => {
    const plans = planTrips(station("Hualqui"), station("Mercado"));
    const train = plans.find((plan) => plan.legs.length === 1 && plan.legs[0].mode === "train");
    expect(train?.legs[0].code).toBe("L1");
    const times = estimatePlanTimes(train!, null, null, Date.parse("2026-10-05T09:45:00-03:00"));
    expect(times.reporting).toBe(true);
    expect(times.leaveInSeconds).toBeGreaterThan(0);
    expect(times.destSeconds).toBeGreaterThan(40 * 60);
    expect(times.destSeconds).toBeLessThan(90 * 60);
  });

  it("combina L1 y L2 en Concepción", () => {
    const plans = planTrips(station("Hualqui"), station("Coronel"));
    const combo = plans.find(
      (plan) => plan.legs.length === 2 && plan.legs.every((leg) => leg.mode === "train")
    );
    expect(combo).toBeTruthy();
    expect(estimatePlanTimes(combo!, null, null, MONDAY_10AM).reporting).toBe(true);
  });

  it("ofrece tren y micro cuando el destino queda lejos de la estación", () => {
    const concepcion = station("Concepción");
    const destination: TripPlace = {
      id: "test:lejos",
      label: "Destino a 1,4 km de la estación",
      lat: concepcion.lat + 0.011,
      lng: concepcion.lng + 0.007,
    };
    const plans = planTrips(station("Los Canelos"), destination, MONDAY_10AM);
    const combined = plans.find(
      (plan) => plan.legs.length === 2 && plan.legs[0].mode === "train" && !plan.legs[1].mode
    );
    expect(combined).toBeTruthy();
    expect(combined!.alightWalk).toBeLessThan(600);
  });

  it("planifica desde un tren seleccionado sin caminar a la estación", () => {
    const L1 = BUS_LINES.find((line) => line.id === "line-L1")!;
    const trains = scheduledTrains(L1, MONDAY_10AM);
    expect(trains.length).toBeGreaterThan(0);
    const train = trains.find((item) => {
      const variant = L1.variants.find((entry) => entry.id === `${item.code}-${item.direction}`);
      const last = variant?.landmarks.at(-1);
      return last != null && metersBetween(item, last.coordinates) > 400;
    });
    expect(train).toBeTruthy();
    const variant = L1.variants.find((entry) => entry.id === `${train!.code}-${train!.direction}`)!;
    const last = variant.landmarks.at(-1)!;
    const riding = planTrips(placeFromVehicle(train!), {
      id: `stop:${last.id}`,
      label: last.name,
      lat: last.coordinates.lat,
      lng: last.coordinates.lng,
    }, MONDAY_10AM).find((plan) => plan.legs[0].serviceId === variant.id);
    expect(riding?.boardWalk).toBe(0);
    expect(riding?.boarded?.plate).toBe(train!.plate);
    const times = estimatePlanTimes(riding!, null, null, MONDAY_10AM);
    expect(times.leaveInSeconds).toBeNull();
    expect(times.reporting).toBe(true);
  });

  it("de madrugada espera el primer tren y de noche ya no quedan", () => {
    const plans = planTrips(station("Hualqui"), station("Mercado"));
    const train = plans.find((plan) => plan.legs[0].mode === "train")!;
    const early = estimatePlanTimes(train, null, null, Date.parse("2026-10-05T03:00:00-03:00"));
    expect(early.reporting).toBe(true);
    expect(early.waitSeconds).toBeGreaterThan(3 * 3600);
    const late = estimatePlanTimes(train, null, null, Date.parse("2026-10-05T23:30:00-03:00"));
    expect(late.reporting).toBe(false);
  });
});
