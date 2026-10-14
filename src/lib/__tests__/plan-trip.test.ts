import { describe, expect, it } from "vitest";
import { MAP_STOPS, stopsForService } from "@/lib/map-stops";
import { locateOnPath, metersBetween, pointAlongPath, predictBus } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";
import { BUS_LINES } from "@/lib/routes";
import {
  busEtaSeconds,
  compareTripPlans,
  estimatePlanTimes,
  planTrips,
  walkSeconds,
  type TripPlace,
  type TripSortKey,
} from "@/lib/plan-trip";

function place(stop: { id: string; name: string; lat: number; lng: number }): TripPlace {
  return { id: `stop:${stop.id}`, label: stop.name, lat: stop.lat, lng: stop.lng };
}

describe("compareTripPlans", () => {
  const key = (reachable: boolean, destSeconds: number | null): TripSortKey => ({
    reachable,
    destSeconds,
  });

  it("puts the fastest open trips first and closed ones after them", () => {
    const plans = [
      key(false, 400),
      key(true, 900),
      key(true, 500),
      key(false, 200),
    ];
    const ordered = [...plans].sort(compareTripPlans);
    expect(ordered).toEqual([key(true, 500), key(true, 900), key(false, 200), key(false, 400)]);
  });
});

describe("walkSeconds", () => {
  it("does not pad a short walk to a stop into an extra minute", () => {
    // 400 m crow-flies at a normal urban pace, with a small street wiggle — under 6 min.
    expect(walkSeconds(400)).toBeLessThan(6 * 60);
    expect(walkSeconds(400)).toBeGreaterThan(4 * 60);
  });
});

describe("busEtaSeconds", () => {
  const now = Date.parse("2026-01-01T12:00:00Z");

  it("is shorter for older fixes because the bus kept moving", () => {
    const fresh = busEtaSeconds(1500, new Date(now).toISOString(), now);
    const old = busEtaSeconds(1500, new Date(now - 40_000).toISOString(), now);
    expect(old).toBeLessThan(fresh);
  });

  it("never goes negative", () => {
    expect(busEtaSeconds(10, new Date(now - 120_000).toISOString(), now)).toBe(0);
  });

  it("subtracts the same lead the map icon uses", () => {
    const seenAt = new Date(now - 20_000).toISOString();
    const speed = 8;
    const remaining = 1500;
    const raw = { lat: -36.8, lng: -73.09, bearing: 90 };
    const predicted = predictBus(
      {
        plate: "ABCD12",
        ...raw,
        direction: "I",
        seenAt,
      },
      null,
      { plate: "ABCD12", seenAt, speed, ...raw },
      now
    );
    const lead = metersBetween(raw, predicted);
    const eta = busEtaSeconds(remaining, seenAt, now, speed);
    expect(remaining - eta * speed).toBeCloseTo(lead, 0);
  });
});

describe("planTrips", () => {
  const service = MAP_STOPS.find((stop) => stop.lines.length > 0)!.lines[0];
  const stops = stopsForService(service.serviceId);
  const from = place(stops[1]);
  const to = place(stops[Math.min(stops.length - 1, 14)]);

  it("finds direct plans between two stops of a known service", () => {
    const plans = planTrips(from, to);
    expect(plans.length).toBeGreaterThan(0);
    expect(plans.some((plan) => plan.legs.length === 1)).toBe(true);
  });

  it("also offers lines that only pass near a stop", () => {
    const plans = planTrips(from, to);
    const serving = new Set(plans.filter((plan) => plan.boardWalk === 0).map((plan) => plan.legs[0].code));
    expect(plans.some((plan) => plan.boardWalk > 0 && !serving.has(plan.legs[0].code))).toBe(true);
  });

  it("keeps transfers next to direct options without repeating their lines", () => {
    const started = performance.now();
    const plans = planTrips(from, to);
    expect(performance.now() - started).toBeLessThan(1500);
    const directCodes = new Set(plans.filter((plan) => plan.legs.length === 1).map((plan) => plan.legs[0].code));
    for (const plan of plans.filter((item) => item.legs.length > 1)) {
      expect(plan.legs.some((leg) => directCodes.has(leg.code))).toBe(false);
    }
    expect(new Set(plans.map((plan) => plan.id)).size).toBe(plans.length);
  });

  it("boards at the stop on the corner instead of walking ahead along the same line", () => {
    // A traveler on Los Carrera esq. Lientur: line 32G stops right there, and again 410 m ahead.
    const origin: TripPlace = { id: "point:a", label: "A", lat: -36.81775, lng: -73.03819 };
    const destination: TripPlace = { id: "point:b", label: "B", lat: -36.7394, lng: -72.9975 };
    const direct = planTrips(origin, destination).filter((plan) => plan.legs.length === 1);
    const line = direct.find((plan) => plan.legs[0].code === "32G");
    expect(line).toBeDefined();
    expect(line!.boardWalk).toBeLessThan(60);
    expect(line!.legs[0].boardName).toContain("Lientur");
    const sister = direct.find((plan) => plan.legs[0].code === "30B");
    expect(sister?.boardWalk).toBeLessThan(60);
  });

  it("also lists other stops and stations of the same line", () => {
    const origin: TripPlace = { id: "point:a", label: "A", lat: -36.81775, lng: -73.03819 };
    const destination: TripPlace = { id: "point:b", label: "B", lat: -36.7394, lng: -72.9975 };
    const sameLine = planTrips(origin, destination).filter((plan) => plan.legs[0].code === "32G" && plan.legs.length === 1);
    const boards = new Set(sameLine.map((plan) => plan.legs[0].boardName));
    expect(boards.size).toBeGreaterThan(1);
    expect([...boards].some((name) => name.includes("Lientur"))).toBe(true);
  });

  // No line serves this pair directly, so the planner has to combine two of them.
  const changeFrom: TripPlace = { id: "point:c1", label: "C1", lat: -36.84163, lng: -73.10703 };
  const changeTo: TripPlace = { id: "point:c2", label: "C2", lat: -36.78033, lng: -73.04794 };

  it("offers every line that serves a trip, not just the first few", () => {
    // Plaza Independencia to Penco: more than eight lines run it, and 30C is one of them.
    const origin: TripPlace = { id: "point:o", label: "Centro", lat: -36.827, lng: -73.0503 };
    const destination: TripPlace = { id: "point:d", label: "Penco", lat: -36.741, lng: -72.9965 };
    const codes = new Set(
      planTrips(origin, destination)
        .filter((plan) => plan.legs.length === 1)
        .map((plan) => plan.legs[0].code)
    );
    for (const code of ["30C", "32K", "17M", "411", "30B", "32G"]) expect(codes).toContain(code);
  });

  it("changes lines at intermediate stops, walking a little between them if needed", () => {
    const transfers = planTrips(changeFrom, changeTo).filter((plan) => plan.legs.length > 1);
    expect(transfers.length).toBeGreaterThan(0);
    for (const plan of transfers) {
      const [first, second] = plan.legs;
      const gap = metersBetween(first.alight, second.board);
      const maxWalk = plan.legs.some((leg) => leg.mode === "train") ? 600 : 150;
      expect(plan.transferWalk ?? 0).toBeLessThanOrEqual(maxWalk);
      expect(Math.abs(gap - (plan.transferWalk ?? 0))).toBeLessThan(2);
      expect(plan.walkMeters).toBe(plan.boardWalk + (plan.transferWalk ?? 0) + plan.alightWalk);
    }
  });

  it("walks the last stretch when the destination is within 300 m, instead of changing bus or train", () => {
    const transfers = planTrips(changeFrom, changeTo).filter((plan) => plan.legs.length > 1);
    expect(transfers.length).toBeGreaterThan(0);
    for (const plan of transfers) {
      expect(metersBetween(plan.legs[0].alight, changeTo)).toBeGreaterThan(300);
      expect(metersBetween(plan.legs[1].board, changeTo)).toBeGreaterThan(300);
    }
  });

  it("counts the walk between change stops in the trip time", () => {
    const plan = planTrips(changeFrom, changeTo).find((item) => item.legs.length > 1)!;
    const without = estimatePlanTimes({ ...plan, transferWalk: 0 }, null);
    const walking = estimatePlanTimes({ ...plan, transferWalk: 130 }, null);
    expect(walking.destSeconds - without.destSeconds).toBeCloseTo(walkSeconds(130), 0);
  });

  it("lists the quickest trips first and keeps them in the cut", () => {
    const plans = planTrips(from, to);
    const seconds = plans.map((plan) => estimatePlanTimes(plan, null).destSeconds);
    const quickest = Math.min(...seconds);
    expect(seconds[0]).toBeLessThanOrEqual(quickest * 1.25);
    expect(seconds.slice(0, 3).some((value) => value <= quickest * 1.05)).toBe(true);
  });

  it("returns nothing for points that are practically the same", () => {
    expect(planTrips(from, from)).toEqual([]);
  });

  it("estimates a longer trip when no bus is reporting than when one is close", () => {
    const plan = planTrips(from, to)
      .filter((item) => item.legs.length === 1)
      .reduce((best, item) => (item.boardWalk < best.boardWalk ? item : best));
    const blind = estimatePlanTimes(plan, null);
    const reachable = Math.ceil(walkSeconds(plan.boardWalk) * 5.5) + 50;
    const close = estimatePlanTimes(plan, { plate: "ZZZZ99", meters: reachable });
    expect(close.waitSeconds).not.toBeNull();
    expect(close.reporting).toBe(true);
    expect(close.destSeconds).toBeLessThanOrEqual(blind.destSeconds);
  });

  it("still catches a bus that arrives while you walk at a normal pace", () => {
    const plan = planTrips(from, to).find((item) => item.boardWalk >= 150)!;
    const metersAway = Math.ceil((plan.boardWalk / 1.4) * 5.5);
    const times = estimatePlanTimes(plan, { plate: "CATCH1", meters: metersAway });
    expect(times.plate).toBe("CATCH1");
    expect(times.reporting).toBe(true);
    expect(times.leaveInSeconds).toBeGreaterThan(-30);
  });

  it("skips buses you cannot reach in time and takes the next one", () => {
    const plan = planTrips(from, to).find((item) => item.boardWalk >= 150)!;
    const walk = walkSeconds(plan.boardWalk);
    const gone = { plate: "GONE01", meters: 20 };
    const next = { plate: "NEXT02", meters: Math.ceil(walk * 5.5) + 1500 };

    const skipped = estimatePlanTimes(plan, [gone, next]);
    expect(skipped.plate).toBe("NEXT02");
    expect(skipped.reporting).toBe(true);

    const missed = estimatePlanTimes(plan, [gone]);
    expect(missed.plate).toBeNull();
    expect(missed.reporting).toBe(false);
  });

  it("is not reporting for a transfer whose second bus has already gone by", () => {
    const night = Date.parse("2026-10-05T03:00:00-03:00");
    const plan = planTrips(changeFrom, changeTo)
      .filter((item) => item.legs.length > 1 && item.legs.every((leg) => leg.mode !== "train"))
      .sort((a, b) => b.legs[0].rideMeters - a.legs[0].rideMeters)[0];
    const ahead = { plate: "AHEAD1", meters: 20 };
    const firstBus = { plate: "FIRST1", meters: Math.ceil(walkSeconds(plan.boardWalk) * 5.5) + 200 };
    expect(estimatePlanTimes(plan, firstBus, ahead, night).reporting).toBe(false);
    const later = { plate: "LATER1", meters: 40_000 };
    const caught = estimatePlanTimes(plan, firstBus, [ahead, later], night);
    expect(caught.reporting).toBe(true);
    expect(caught.transferPlate).toBe("LATER1");
    expect(caught.transferWaitSeconds).toBeGreaterThan(walkSeconds(plan.boardWalk));
  });

  describe("Biotren y buses", () => {
    const stations = (id: string) => BUS_LINES.find((line) => line.id === id)!.variants[0].landmarks;
    const l1 = stations("line-L1");
    const l2 = stations("line-L2");
    const at = (landmark: { coordinates: { lat: number; lng: number } }, id: string): TripPlace => ({
      id: `point:${id}`,
      label: id,
      ...landmark.coordinates,
    });
    const downtown: TripPlace = { id: "point:centro", label: "Centro", lat: -36.827, lng: -73.0503 };
    const penco: TripPlace = { id: "point:penco", label: "Penco", lat: -36.741, lng: -72.9965 };
    const hualqui = at(l1[l1.length - 1], "hualqui");
    const monday7 = Date.parse("2026-10-05T07:00:00-03:00");
    const monday2330 = Date.parse("2026-10-05T23:30:00-03:00");
    const kinds = (plan: { legs: { mode?: "train" }[] }) =>
      plan.legs.map((leg) => (leg.mode === "train" ? "train" : "bus")).join(">");
    const reachable = (plan: { boardWalk: number }) => [
      { plate: "BUS001", meters: Math.ceil(walkSeconds(plan.boardWalk) * 5.5) + 300 },
    ];

    it("plans a direct train between two stations", () => {
      const plans = planTrips(at(l1[0], "mercado"), hualqui);
      const direct = plans.find((plan) => plan.legs.length === 1 && plan.legs[0].mode === "train");
      expect(direct).toBeDefined();
      expect(direct!.legs[0].code).toBe("L1");
      expect(direct!.legs[0].stopCount).toBe(l1.length - 1);
    });

    it("changes between the two train lines at Concepción", () => {
      const plans = planTrips(at(l1[3], "a"), at(l2[8], "b"), monday7);
      const change = plans.find((plan) => kinds(plan) === "train>train");
      expect(change).toBeDefined();
      expect(change!.legs.map((leg) => leg.code)).toEqual(["L1", "L2"]);
      expect(change!.legs[0].alightName).toBe(change!.legs[1].boardName);
    });

    it("combines a bus with the train, in both orders", () => {
      const toTrain = planTrips(downtown, hualqui, monday7).map(kinds);
      expect(toTrain).toContain("bus>train");
      const fromTrain = planTrips(hualqui, penco, monday7).map(kinds);
      expect(fromTrain).toContain("train>bus");
    });

    it("walks little between the bus stop and the station when changing", () => {
      for (const plan of planTrips(downtown, hualqui, monday7).filter((item) => kinds(item) === "bus>train")) {
        const [bus, train] = plan.legs;
        expect(metersBetween(bus.alight, train.board)).toBeLessThanOrEqual(150 + 2);
      }
    });

    it("times mixed trips with the timetable while service runs", () => {
      const busFirst = planTrips(downtown, hualqui, monday7).find((plan) => kinds(plan) === "bus>train")!;
      const withBus = estimatePlanTimes(busFirst, reachable(busFirst), null, monday7);
      expect(withBus.reporting).toBe(true);
      expect(withBus.destSeconds).toBeGreaterThan(0);

      const trainFirst = planTrips(hualqui, penco, monday7).find((plan) => kinds(plan) === "train>bus")!;
      const later = [{ plate: "BUS002", meters: 30_000 }];
      const result = estimatePlanTimes(trainFirst, null, later, monday7);
      expect(result.reporting).toBe(true);
      expect(result.plate).toMatch(/^L1-[IR]-\d\d:\d\d$/);
      expect(result.waitSeconds).toBeGreaterThanOrEqual(0);
      expect(result.destSeconds).toBeGreaterThan(result.waitSeconds ?? 0);
    });

    it("counts a connecting bus as running while its line is in service, even with no bus near the stop yet", () => {
      const origin: TripPlace = { id: "point:csf", label: "Av. Cerro San Francisco", lat: -36.97915, lng: -73.16883 };
      const destination: TripPlace = { id: "point:heras", label: "Las Heras", lat: -36.81439, lng: -73.0336 };
      const afternoon = Date.parse("2026-10-05T14:00:00-03:00");
      const plan = planTrips(origin, destination, afternoon).find((item) => kinds(item) === "train>bus")!;
      expect(plan).toBeDefined();
      expect(estimatePlanTimes(plan, null, null, afternoon).reporting).toBe(true);
    });

    it("offers riding the train to Concepción station and changing to the buses around it", () => {
      const origin: TripPlace = { id: "point:csf", label: "Av. Cerro San Francisco", lat: -36.97915, lng: -73.16883 };
      const destination: TripPlace = { id: "point:heras", label: "Las Heras", lat: -36.81439, lng: -73.0336 };
      const evening = Date.parse("2026-10-05T21:22:00-03:00");
      const plans = planTrips(origin, destination, evening);
      const viaConcepcion = plans.filter(
        (plan) => kinds(plan) === "train>bus" && plan.legs[0].alightName === "Estación Concepción"
      );
      expect(viaConcepcion.length).toBeGreaterThan(0);
      const right = viaConcepcion.find((plan) => plan.transferWalk! < 50);
      expect(right).toBeDefined();
      for (const plan of viaConcepcion) expect(plan.transferWalk).toBeLessThanOrEqual(600);
      expect(viaConcepcion.some((plan) => estimatePlanTimes(plan, null, null, evening).reporting)).toBe(true);
    });

    it("puts lines that still run at the hour of the change ahead of ones that will have closed", () => {
      const origin: TripPlace = { id: "point:csf", label: "Av. Cerro San Francisco", lat: -36.97915, lng: -73.16883 };
      const destination: TripPlace = { id: "point:heras", label: "Las Heras", lat: -36.81439, lng: -73.0336 };
      const evening = Date.parse("2026-10-05T21:22:00-03:00");
      const plans = planTrips(origin, destination, evening);
      const first = plans[0];
      expect(kinds(first)).toBe("train>bus");
      expect(estimatePlanTimes(first, null, null, evening).reporting).toBe(true);
      // 23N stops at 21:30, before the traveler would reach the change.
      const closed = plans.find((plan) => plan.legs[1]?.code === "23N");
      if (closed) expect(estimatePlanTimes(closed, null, null, evening).reporting).toBe(false);
    });

    it("widens the walk to reach a station when nothing runs within 500 m", () => {
      // Golfo de Arauco, Parque Industrial Coronel: no stop within 500 m, Los Canelos station at ~1.2 km.
      const industrial: TripPlace = { id: "point:golfo", label: "Golfo de Arauco", lat: -36.97006, lng: -73.16816 };
      const baquedano: TripPlace = { id: "point:heras", label: "Las Heras", lat: -36.81439, lng: -73.0336 };
      const plans = planTrips(industrial, baquedano);
      expect(plans.length).toBeGreaterThan(0);
      expect(plans.some((plan) => kinds(plan) === "train>bus")).toBe(true);
      for (const plan of plans) expect(plan.boardWalk).toBeLessThanOrEqual(1500);
      expect(planTrips({ ...industrial, lat: -37.2, lng: -73.4 }, baquedano)).toEqual([]);
    });

    it("keeps the short walk when something runs close by", () => {
      for (const plan of planTrips(downtown, hualqui, monday7)) expect(plan.boardWalk).toBeLessThanOrEqual(500);
    });

    it("does not count a train leg as running when no train is left", () => {
      const busFirst = planTrips(downtown, hualqui, monday7).find((plan) => kinds(plan) === "bus>train")!;
      expect(estimatePlanTimes(busFirst, reachable(busFirst), null, monday2330).reporting).toBe(false);
      const trainFirst = planTrips(hualqui, penco, monday7).find((plan) => kinds(plan) === "train>bus")!;
      expect(estimatePlanTimes(trainFirst, null, [{ plate: "BUS002", meters: 30_000 }], monday2330).reporting).toBe(false);
    });
  });

  it("does not start other lines when the origin is a selected bus", () => {
    const origin: TripPlace = {
      id: "bus:ONLY01",
      label: "Micro ONLY01",
      lat: stops[2].lat,
      lng: stops[2].lng,
      kind: "bus",
      serviceId: service.serviceId,
      plate: "ONLY01",
    };
    const plans = planTrips(origin, to);
    expect(plans.length).toBeGreaterThan(0);
    for (const plan of plans) {
      expect(plan.legs[0].serviceId).toBe(service.serviceId);
      expect(plan.boarded?.plate).toBe("ONLY01");
      expect(plan.boardWalk).toBe(0);
    }
  });

  it("can get off at the next stop when already on the bus", () => {
    const dest = stops[Math.min(8, stops.length - 1)];
    const path = pathIndexForService(service.serviceId)!;
    const atDest = locateOnPath(path, dest);
    const behind = pointAlongPath(path, Math.max(0, atDest.along - 300)).point;
    const origin: TripPlace = {
      id: "bus:NEXT01",
      label: "Micro NEXT01",
      lat: behind.lat,
      lng: behind.lng,
      kind: "bus",
      serviceId: service.serviceId,
      plate: "NEXT01",
    };
    const riding = planTrips(origin, place(dest)).find((plan) => plan.boarded);
    expect(riding).toBeTruthy();
    expect(riding!.legs[0].serviceId).toBe(service.serviceId);
    expect(riding!.legs[0].alightName).toBe(dest.name);
    expect(riding!.legs[0].stopCount).toBeLessThanOrEqual(1);
  });

  it("starts from a selected bus already on the line, without walking to board", () => {
    const origin: TripPlace = {
      id: "bus:TEST01",
      label: "Micro TEST01",
      lat: stops[2].lat,
      lng: stops[2].lng,
      kind: "bus",
      serviceId: service.serviceId,
      plate: "TEST01",
    };
    const riding = planTrips(origin, to).find((plan) => plan.legs[0].serviceId === service.serviceId);
    expect(riding).toBeTruthy();
    expect(riding!.boardWalk).toBe(0);
    expect(riding!.boarded?.plate).toBe("TEST01");
    const times = estimatePlanTimes(riding!, null);
    expect(times.leaveInSeconds).toBeNull();
    expect(times.waitSeconds).toBe(0);
    expect(times.reporting).toBe(true);
    expect(times.plate).toBe("TEST01");
  });

  it("still counts as aboard when the GPS is off the stop-to-stop chord", () => {
    const origin: TripPlace = {
      id: "bus:TEST02",
      label: "Micro TEST02",
      lat: stops[2].lat + 0.0025,
      lng: stops[2].lng,
      kind: "bus",
      serviceId: service.serviceId,
      plate: "TEST02",
    };
    const riding = planTrips(origin, to).find((plan) => plan.legs[0].serviceId === service.serviceId);
    expect(riding?.boardWalk).toBe(0);
    expect(riding?.boarded?.plate).toBe("TEST02");
    expect(estimatePlanTimes(riding!, null).leaveInSeconds).toBeNull();
  });

  it("tells how long you can wait before leaving", () => {
    const [plan] = planTrips(from, to);
    const far = estimatePlanTimes(plan, { plate: "ZZZZ99", meters: 3000 });
    expect(far.leaveInSeconds).toBeCloseTo(
      (far.waitSeconds ?? 0) - walkSeconds(plan.boardWalk),
      5
    );
    expect(far.leaveInSeconds).toBeGreaterThan(0);
    expect(estimatePlanTimes(plan, null).leaveInSeconds).toBeNull();
  });
});
