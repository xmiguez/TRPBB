import { isPathStop, orderedStopsOfService, visitsOfStop, type MapStop, type StopLine } from "@/lib/map-stops";
import { approachSpeed, type SpeedProfile } from "@/lib/learned-speed";
import { busEtaSeconds, metersUntilBoard, type TripLeg, type TripPlan } from "@/lib/plan-trip";
import { locateOnPath, projectedOnPath } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";
import type { LiveBus } from "@/lib/types";

const DEFAULT_BUS_MPS = 5.5;
const ON_PATH_M = 180;
const PASSED_M = 40;
const ON_STOP_PATH_M = 30;

export type StopArrival = {
  plate: string;
  seconds: number;
  meters: number;
};

/** Buses of `line` that have not yet passed `stop`, soonest first. */
export function arrivalsAtStop(
  line: StopLine,
  stop: MapStop,
  buses: LiveBus[],
  now = Date.now(),
  profile?: SpeedProfile
): StopArrival[] {
  const speed = approachSpeed(profile, DEFAULT_BUS_MPS);
  if (isPathStop(stop.id)) return arrivalsAlongPath(line, stop, buses, now, speed, profile);

  const visits = visitsOfStop(line.serviceId, stop.id);
  if (visits.length === 0) return [];

  const arrivals: StopArrival[] = [];
  for (const bus of buses) {
    let nearest: number | null = null;
    for (const seq of visits) {
      const meters = metersUntilBoard(line.serviceId, seq, bus);
      if (meters != null && (nearest == null || meters < nearest)) nearest = meters;
    }
    if (nearest == null) continue;
    arrivals.push({
      plate: bus.plate,
      meters: Math.round(nearest),
      seconds: Math.round(busEtaSeconds(nearest, bus.seenAt, now, speed)),
    });
  }
  return arrivals.sort((a, b) => a.seconds - b.seconds);
}

/** Stops that sit between two GTFS stops: distance is measured along the route's road path. */
function arrivalsAlongPath(
  line: StopLine,
  stop: MapStop,
  buses: LiveBus[],
  now: number,
  speed: number,
  profile?: SpeedProfile
): StopArrival[] {
  const path = pathIndexForService(line.serviceId);
  if (!path) return [];
  const target = locateOnPath(path, stop);
  if (target.dist > ON_STOP_PATH_M) return [];

  const arrivals: StopArrival[] = [];
  for (const bus of buses) {
    const located = projectedOnPath(path, bus, now, profile);
    if (located.dist > ON_PATH_M) continue;
    const remaining = target.along - located.along;
    if (remaining < -PASSED_M) continue;
    const meters = Math.max(0, remaining);
    arrivals.push({
      plate: bus.plate,
      meters: Math.round(meters),
      seconds: Math.round(busEtaSeconds(meters, bus.seenAt, now, speed)),
    });
  }
  return arrivals.sort((a, b) => a.seconds - b.seconds);
}

export function formatEta(seconds: number) {
  if (seconds < 45) return "llegando";
  const minutes = Math.round(seconds / 60);
  return minutes <= 1 ? "1 min" : `${minutes} min`;
}

export type ProgressStop = { id: string; lat: number; lng: number };

export type StopProgress = {
  stopId: string;
  state: "passed" | "arriving" | "next" | "upcoming";
  seconds: number | null;
  label: string | null;
};

/**
 * How far a bus has got along the listed stops, using the same road path as the map.
 * `null` when the fix is off that path, so the list does not tick every stop by mistake.
 */
export function progressAtStops(
  serviceId: string,
  stops: ProgressStop[],
  bus: LiveBus | null,
  now = Date.now(),
  profile?: SpeedProfile,
  maxOffPath = ON_PATH_M
): StopProgress[] | null {
  const path = pathIndexForService(serviceId);
  if (!bus || !path || stops.length === 0) return null;
  const located = projectedOnPath(path, bus, now, profile);
  if (located.dist > maxOffPath) return null;

  const speed = approachSpeed(profile, DEFAULT_BUS_MPS);
  let minAlong = 0;
  const items: StopProgress[] = stops.map((stop) => {
    const atStop = locateOnPath(path, stop, Math.max(0, minAlong - 80));
    minAlong = atStop.along;
    const remaining = atStop.along - located.along;
    if (remaining < -PASSED_M) {
      return { stopId: stop.id, state: "passed", seconds: null, label: null };
    }
    const seconds = Math.round(busEtaSeconds(Math.max(0, remaining), bus.seenAt, now, speed));
    return { stopId: stop.id, seconds, state: "upcoming", label: formatEta(seconds) };
  });

  const current = items.find((item) => item.state !== "passed");
  if (current) {
    current.state = current.seconds != null && current.seconds < 45 ? "arriving" : "next";
  }
  return items;
}

/** One progress list per plate that is actually on this service. */
export function progressByPlate(
  serviceId: string,
  stops: ProgressStop[],
  buses: LiveBus[],
  now = Date.now(),
  profile?: SpeedProfile
) {
  const byPlate: Record<string, StopProgress[]> = {};
  for (const bus of buses) {
    const progress = progressAtStops(serviceId, stops, bus, now, profile);
    if (progress) byPlate[bus.plate] = progress;
  }
  return byPlate;
}

const STATE_ORDER = { arriving: 0, next: 1, upcoming: 2, passed: 3 } as const;

/** Status of each plate at one stop. A followed plate owns the row; others stay off it. */
export function marksAtStop(
  byPlate: Record<string, StopProgress[]>,
  stopIndex: number,
  focusPlate: string | null
) {
  const marks: { plate: string; mark: StopProgress }[] = [];
  for (const [plate, progress] of Object.entries(byPlate)) {
    if (focusPlate && plate !== focusPlate) continue;
    const mark = progress[stopIndex];
    if (!mark) continue;
    if (!focusPlate && mark.state === "passed") continue;
    marks.push({ plate, mark });
  }
  return marks.sort((left, right) => {
    if (left.plate === focusPlate && right.plate !== focusPlate) return -1;
    if (right.plate === focusPlate && left.plate !== focusPlate) return 1;
    const order = STATE_ORDER[left.mark.state] - STATE_ORDER[right.mark.state];
    if (order !== 0) return order;
    return (left.mark.seconds ?? 1e9) - (right.mark.seconds ?? 1e9);
  });
}

export function nextStopOf(progress: StopProgress[] | undefined) {
  return progress?.find((item) => item.state === "arriving" || item.state === "next") ?? null;
}

export type LiveRideProgress = {
  nextName: string;
  nextLabel: string | null;
  /** Stops still ahead, including the next one. */
  remaining: number;
  /** Intervals left, same idea as `TripLeg.stopCount`. */
  stopCount: number;
  next: { id: string; lat: number; lng: number };
  remainingMeters: number;
  atAlight: boolean;
  /** Projected vehicle on the route, aligned with the map icon. */
  here: { lat: number; lng: number };
};

const ABOARD_OFF_PATH_M = 400;

export function liveLegStops(leg: TripLeg) {
  return orderedStopsOfService(leg.serviceId).slice(
    leg.boardIndex,
    leg.boardIndex + leg.stopCount + 1
  );
}

/** Stop-by-stop progress of one ride, using the vehicle (or the traveller) on the route. */
export function liveLegProgress(
  leg: TripLeg,
  bus: LiveBus | null,
  now = Date.now(),
  profile?: SpeedProfile
): StopProgress[] | null {
  if (!bus) return null;
  const stops = liveLegStops(leg);
  if (stops.length === 0) return null;
  return progressAtStops(
    leg.serviceId,
    stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
    bus,
    now,
    profile,
    ABOARD_OFF_PATH_M
  );
}

/** Where a boarded trip is along its first leg, given the vehicle's live position. */
export function liveRideProgress(
  plan: TripPlan,
  bus: LiveBus | null,
  now = Date.now(),
  profile?: SpeedProfile
): LiveRideProgress | null {
  const first = plan.legs[0];
  if (!bus || !first) return null;
  const stops = liveLegStops(first);
  if (stops.length === 0) return null;
  const progress = liveLegProgress(first, bus, now, profile);
  if (!progress) return null;
  const current = nextStopOf(progress);
  const stop = current && stops.find((item) => item.id === current.stopId);
  if (!current || !stop) return null;
  const remaining = progress.filter((item) => item.state !== "passed").length;
  const path = pathIndexForService(first.serviceId);
  const located = path ? projectedOnPath(path, bus, now, profile) : null;
  const alight = path ? locateOnPath(path, first.alight) : null;
  const remainingMeters =
    located && alight ? Math.max(0, alight.along - located.along) : Math.max(0, first.rideMeters);
  return {
    nextName: stop.name,
    nextLabel: current.label,
    remaining,
    stopCount: Math.max(0, remaining - 1),
    next: { id: stop.id, lat: stop.lat, lng: stop.lng },
    remainingMeters,
    atAlight: remaining <= 1,
    here: located?.point ?? { lat: bus.lat, lng: bus.lng },
  };
}
