import { isPathStop, orderedStopsOfService, visitsOfStop, type MapStop, type StopLine } from "@/lib/map-stops";
import { approachSpeed, travelSeconds, type SpeedProfile } from "@/lib/learned-speed";
import { busEtaSeconds, metersUntilBoard, type TripLeg, type TripPlan } from "@/lib/plan-trip";
import { locateOnPath, projectedOnPath } from "@/lib/predict-bus";
import { isTrainService, trainServices } from "@/lib/scheduled-trains";
import { pathIndexForService } from "@/lib/service-paths";
import type { LiveBus } from "@/lib/types";

const DEFAULT_BUS_MPS = 5.5;
/** Same cruise used to time a Biotren when the timetable stretch is unknown. */
const DEFAULT_TRAIN_MPS = 9;
const ON_PATH_M = 180;
const ON_STOP_PATH_M = 30;
/**
 * The map icon trails the projected point, so a bus stays "llegando" until the
 * projection is this far past the stop — otherwise it leaves the list too soon.
 */
const STILL_AT_STOP_M = 120;
/** After passing the stop, keep the bus on the map this far along the route. */
const KEEP_PAST_M = 1_200;

export type StopArrival = {
  plate: string;
  seconds: number;
  meters: number;
};

function etaFromAlong(meters: number, fromAlong: number, speed: number, profile?: SpeedProfile) {
  if (meters <= 0) return 0;
  return Math.round(travelSeconds(profile, fromAlong, fromAlong + meters, speed));
}

/**
 * Metres still to go to `stop` along the same projection as the map icon.
 * Negative when the bus has already passed.
 */
function remainingToStop(
  line: StopLine,
  stop: MapStop,
  bus: LiveBus,
  now: number,
  profile?: SpeedProfile
): { remaining: number; along: number } | null {
  const path = pathIndexForService(line.serviceId);
  if (!path) return null;
  const located = projectedOnPath(path, bus, now, profile);
  if (located.dist > ON_PATH_M) return null;

  if (isPathStop(stop.id)) {
    const target = locateOnPath(path, stop);
    if (target.dist > ON_STOP_PATH_M) return null;
    return { remaining: target.along - located.along, along: located.along };
  }

  const visits = visitsOfStop(line.serviceId, stop.id);
  if (visits.length === 0) return null;
  const target = locateOnPath(path, stop);
  let nearest: number | null = null;
  for (const seq of visits) {
    const meters = metersUntilBoard(line.serviceId, seq, located.point);
    if (meters != null && meters > 0 && (nearest == null || meters < nearest)) nearest = meters;
  }
  if (nearest != null) return { remaining: nearest, along: located.along };
  return { remaining: target.along - located.along, along: located.along };
}

function gpsArrival(
  line: StopLine,
  stop: MapStop,
  bus: LiveBus,
  now: number,
  speed: number
): StopArrival | null {
  const visits = visitsOfStop(line.serviceId, stop.id);
  if (visits.length === 0) return null;
  let nearest: number | null = null;
  for (const seq of visits) {
    const meters = metersUntilBoard(line.serviceId, seq, bus);
    if (meters != null && (nearest == null || meters < nearest)) nearest = meters;
  }
  if (nearest == null) return null;
  return {
    plate: bus.plate,
    meters: Math.round(nearest),
    seconds: Math.round(busEtaSeconds(nearest, bus.seenAt, now, speed)),
  };
}

/** Buses of `line` that have not yet passed `stop`, soonest first. */
export function arrivalsAtStop(
  line: StopLine,
  stop: MapStop,
  buses: LiveBus[],
  now = Date.now(),
  profile?: SpeedProfile
): StopArrival[] {
  const speed = approachSpeed(profile, DEFAULT_BUS_MPS);
  const arrivals: StopArrival[] = [];
  for (const bus of buses) {
    const found = remainingToStop(line, stop, bus, now, profile);
    if (found) {
      if (found.remaining < -STILL_AT_STOP_M) continue;
      const meters = Math.max(0, found.remaining);
      arrivals.push({
        plate: bus.plate,
        meters: Math.round(meters),
        seconds: etaFromAlong(meters, found.along, speed, profile),
      });
      continue;
    }
    const fallback = isPathStop(stop.id) ? null : gpsArrival(line, stop, bus, now, speed);
    if (fallback) arrivals.push(fallback);
  }
  return arrivals.sort((a, b) => a.seconds - b.seconds);
}

/** Live buses still heading to `stop`, tagged with the line they are running. */
export function approachingBusesAtStop(
  stop: MapStop,
  busesByService: Record<string, LiveBus[]>,
  now = Date.now(),
  profiles: Record<string, SpeedProfile> = {}
): LiveBus[] {
  const seen = new Set<string>();
  const approaching: LiveBus[] = [];
  for (const line of stop.lines) {
    const buses = busesByService[line.serviceId] ?? [];
    const arrivals = arrivalsAtStop(line, stop, buses, now, profiles[line.serviceId]);
    const byPlate = new Map(buses.map((bus) => [bus.plate, bus]));
    for (const arrival of arrivals) {
      const bus = byPlate.get(arrival.plate);
      if (!bus || seen.has(bus.plate)) continue;
      seen.add(bus.plate);
      approaching.push(tagBus(bus, line));
    }
  }
  return approaching;
}

function tagBus(bus: LiveBus, line: StopLine): LiveBus {
  return {
    ...bus,
    code: bus.code ?? line.code,
    color: bus.color ?? line.color,
    lineId: bus.lineId ?? `line-${line.code}`,
    direction: bus.direction ?? line.direction,
  };
}

/**
 * Buses of the stop's lines that are still approaching or have just passed,
 * so they stay on their route after the panel drops "llegando".
 */
export function busesAroundStop(
  stop: MapStop,
  busesByService: Record<string, LiveBus[]>,
  now = Date.now(),
  profiles: Record<string, SpeedProfile> = {}
): LiveBus[] {
  const seen = new Set<string>();
  const around: LiveBus[] = [];
  for (const line of stop.lines) {
    for (const bus of busesByService[line.serviceId] ?? []) {
      if (seen.has(bus.plate)) continue;
      const found = remainingToStop(line, stop, bus, now, profiles[line.serviceId]);
      if (!found || found.remaining < -KEEP_PAST_M) continue;
      seen.add(bus.plate);
      around.push(tagBus(bus, line));
    }
  }
  return around;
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

  const speed = approachSpeed(
    profile,
    isTrainService(serviceId) ? DEFAULT_TRAIN_MPS : DEFAULT_BUS_MPS
  );
  let minAlong = 0;
  const items: StopProgress[] = stops.map((stop) => {
    const atStop = locateOnPath(path, stop, Math.max(0, minAlong - 80));
    minAlong = atStop.along;
    const remaining = atStop.along - located.along;
    if (remaining < -STILL_AT_STOP_M) {
      return { stopId: stop.id, state: "passed", seconds: null, label: null };
    }
    const seconds = Math.round(travelSeconds(profile, located.along, atStop.along, speed));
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

/** Biotren stations live on the line geometry, not in the bus stop index. */
function trainStopsOf(serviceId: string): MapStop[] {
  const train = trainServices().find((item) => item.id === serviceId);
  if (!train) return [];
  return train.stations.map((station) => ({
    id: station.id,
    name: station.name,
    lat: station.coordinates.lat,
    lng: station.coordinates.lng,
    lines: [],
  }));
}

export function liveLegStops(leg: TripLeg) {
  const stops = orderedStopsOfService(leg.serviceId);
  const sequence = stops.length > 0 ? stops : trainStopsOf(leg.serviceId);
  return sequence.slice(leg.boardIndex, leg.boardIndex + leg.stopCount + 1);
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
