import type { Coordinates } from "@/lib/types";
import { plannerBase, type PlannerService, type StopTuple } from "@/lib/planner-data";
import { approachSpeed, travelSeconds, type SpeedProfile } from "@/lib/learned-speed";
import { locateOnPath, projectedLeadMeters, slicePathBetween } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";
import { serviceStatusOf } from "@/lib/service-hours";
import {
  nextTrainRide,
  santiagoSeconds,
  trainServices,
  trainWaitSeconds,
  typicalTrainSeconds,
} from "@/lib/scheduled-trains";

/** The bus index plus the Biotren: stations become stops and each direction a service. */
function withTrains(base: { stops: StopTuple[]; services: PlannerService[] }) {
  const stops = [...base.stops];
  const services = [...base.services];
  const stationIndex = new Map<string, number>();

  for (const train of trainServices()) {
    const stopIndexes = train.stations.map((station) => {
      const key = station.name;
      const known = stationIndex.get(key);
      if (known != null) return known;
      stops.push([station.id, station.name, station.coordinates.lat, station.coordinates.lng]);
      stationIndex.set(key, stops.length - 1);
      return stops.length - 1;
    });
    services.push({
      id: train.id,
      code: train.code,
      direction: train.direction,
      headsign: train.headsign,
      color: train.color,
      stops: stopIndexes,
      mode: "train",
    });
  }
  return { stops, services };
}

const index = withTrains(plannerBase);

const WALK_METERS = 500;
export const MAX_PLAN_WALK_METERS = 1500;
const NEAR_STOP_METERS = 400;
const TIE_SECONDS_PER_METER = 0.05;
const MAX_TRANSFER_BOARDS = 3;
const TRANSFER_WALK_METERS = 150;
// Getting off at a station, the buses worth looking for are the ones around it, not only at its door.
const STATION_TRANSFER_WALK_METERS = 600;
const LONG_FINAL_WALK_METERS = 600;
const MAX_DIRECT_PLANS = 30;
const MAX_CLOSE_DIRECT_PLANS = 3;
const CLOSE_BOARD_METERS = 100;
// Which lines are actually running is only known once the live feed answers, after
// planning. A low cap here would drop valid lines that turn out to be the ones with
// buses on the road, so the cut is generous and the screen filters afterwards.
const MAX_TRANSFER_PLANS = 12;

export type TripPlace = {
  id: string;
  label: string;
  lat: number;
  lng: number;
  kind?: "address" | "street" | "place" | "stop" | "bus" | "train";
  hint?: string;
  precision?: "exact" | "interpolated" | "approx";
  /** Service the traveler is already on, when `kind` is a vehicle. */
  serviceId?: string;
  plate?: string;
};

export type TripLeg = {
  serviceId: string;
  lineId: string;
  code: string;
  directionLabel: string;
  headsign: string;
  color: string;
  boardName: string;
  alightName: string;
  board: Coordinates;
  alight: Coordinates;
  path: Coordinates[];
  rideMeters: number;
  stopCount: number;
  boardIndex: number;
  mode?: "train";
};

export type TripPlan = {
  id: string;
  legs: TripLeg[];
  walkMeters: number;
  boardWalk: number;
  alightWalk: number;
  /** Walk between the stop where the first line drops you and the one where the second picks you up. */
  transferWalk?: number;
  /** Already riding the first vehicle; remaining metres to its next stop. */
  boarded?: { plate: string; approachMeters: number; remainingMeters?: number };
};

export type ApproachingBus = {
  plate: string;
  meters: number;
  seenAt?: string;
};

/** Open trips sort by arrival, soonest first. Closed services follow, also by arrival. */
export type TripSortKey = {
  reachable: boolean;
  destSeconds: number | null;
};

export function compareTripPlans(left: TripSortKey, right: TripSortKey) {
  if (left.reachable !== right.reachable) return left.reachable ? -1 : 1;
  if (left.destSeconds == null && right.destSeconds == null) return 0;
  if (left.destSeconds == null) return 1;
  if (right.destSeconds == null) return -1;
  return left.destSeconds - right.destSeconds;
}

export type PlanTimes = {
  plate: string | null;
  waitSeconds: number | null;
  /** How long you can wait before leaving to still catch the bus; negative means you would miss it. */
  leaveInSeconds: number | null;
  destSeconds: number;
  /** Every leg of the plan has a bus reporting on its line right now. */
  reporting: boolean;
  /** Epoch ms the other fields are relative to, so a clock time does not drift as the screen ages. */
  computedAt: number;
  /** Vehicle that meets the traveller at a transfer, when the plan has one. */
  transferPlate?: string | null;
  /** Seconds from `computedAt` until that vehicle reaches the change stop. */
  transferWaitSeconds?: number | null;
};

const visits = new Map<number, { service: number; seq: number }[]>();
index.services.forEach((service, serviceIndex) => {
  service.stops.forEach((stopIndex, seq) => {
    const list = visits.get(stopIndex) ?? [];
    list.push({ service: serviceIndex, seq });
    visits.set(stopIndex, list);
  });
});

const CELL_DEG = 0.002;
const stopGrid = new Map<string, number[]>();
index.stops.forEach((stop, stopIndex) => {
  const key = `${Math.floor(stop[2] / CELL_DEG)}:${Math.floor(stop[3] / CELL_DEG)}`;
  const cell = stopGrid.get(key);
  if (cell) cell.push(stopIndex);
  else stopGrid.set(key, [stopIndex]);
});

const aroundCache = new Map<string, { stop: number; meters: number }[]>();

/** The stop itself plus every other stop within `limit` meters of it. */
function stopsAround(stopIndex: number, limit = TRANSFER_WALK_METERS) {
  const cacheKey = `${stopIndex}:${limit}`;
  const cached = aroundCache.get(cacheKey);
  if (cached) return cached;
  const center = stopCoords(stopIndex);
  const row = Math.floor(center.lat / CELL_DEG);
  const col = Math.floor(center.lng / CELL_DEG);
  const cells = Math.max(1, Math.ceil(limit / 170));
  const found: { stop: number; meters: number }[] = [{ stop: stopIndex, meters: 0 }];
  for (let dr = -cells; dr <= cells; dr += 1) {
    for (let dc = -cells; dc <= cells; dc += 1) {
      for (const other of stopGrid.get(`${row + dr}:${col + dc}`) ?? []) {
        if (other === stopIndex) continue;
        const distance = meters(center, stopCoords(other));
        if (distance <= limit) found.push({ stop: other, meters: distance });
      }
    }
  }
  aroundCache.set(cacheKey, found);
  return found;
}

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const BUS_MPS = 5.5;
/**
 * Walking distances in the plan are straight lines. Streets add a little, but a short hop
 * to a stop is not a city-grid commute, and someone catching a bus walks at a normal urban
 * pace (~5 km/h), not a stroll. Padding both used to skip vehicles that were still catchable.
 */
const WALK_DETOUR = 1.1;
const WALK_MPS = 1.4 / WALK_DETOUR;
/**
 * Be at the platform this long before the published departure. The train already dwells about
 * a minute, so this is only the last steps onto the platform — not an extra safety minute.
 */
export const TRAIN_BOARD_BUFFER_S = 20;
/** From the train stopping to being out of the station and walking. */
const TRAIN_EXIT_S = 60;

export function walkSeconds(meters: number) {
  return meters / WALK_MPS;
}
const DWELL_S = 10;
const DEFAULT_HEADWAY_S = 360;
const TRANSFER_BUFFER_S = 120;
const LIVE_HORIZON_S = 1200;
const CLOSED_PENALTY_S = 4 * 3600;
const LATER_LEG_S = 1500;

function closedAfter(serviceId: string, seconds: number, now: number) {
  return serviceStatusOf(serviceId, new Date(now + seconds * 1000)).state === "closed";
}

function meters(from: Coordinates, to: Coordinates) {
  const earth = 6371000;
  const dLat = ((to.lat - from.lat) * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(h));
}

function stopPlace(stopIndex: number): TripPlace {
  const [id, name, lat, lng] = index.stops[stopIndex];
  return { id: `stop:${stopIndex}:${id}`, label: name, lat, lng };
}

function stopCoords(stopIndex: number): Coordinates {
  const stop = index.stops[stopIndex];
  return { lat: stop[2], lng: stop[3] };
}

export function searchStops(query: string, limit = 8): TripPlace[] {
  const normalized = normalize(query.trim());
  if (normalized.length < 2) return [];

  const matches: { rank: number; stopIndex: number }[] = [];
  index.stops.forEach((stop, stopIndex) => {
    const rank = normalize(stop[1]).indexOf(normalized);
    if (rank >= 0) matches.push({ rank, stopIndex });
  });

  return matches
    .sort((a, b) => a.rank - b.rank || a.stopIndex - b.stopIndex)
    .slice(0, limit)
    .map((match) => stopPlace(match.stopIndex));
}

function isExactStop(place: TripPlace, stopIndex: number) {
  if (!place.id.startsWith("stop:")) return false;
  const rest = place.id.slice(5);
  const stopId = index.stops[stopIndex]?.[0];
  if (!stopId) return false;
  if (rest === stopId) return true;
  const colon = rest.indexOf(":");
  if (colon < 0) return false;
  return rest.slice(colon + 1) === stopId || rest.startsWith(`${stopIndex}:`);
}

/**
 * Stops of a service the traveler can reach on foot. A place that is itself a stop also
 * lists the stops around it, so lines that merely pass nearby show up as alternatives
 * instead of only the lines that serve that exact stop.
 */
type BoardHit = { seq: number; meters: number; aboard?: boolean; approach?: number; at?: Coordinates };

function nearby(service: PlannerService, place: TripPlace, walk = WALK_METERS): BoardHit[] {
  const radius = place.id.startsWith("stop:") ? Math.max(NEAR_STOP_METERS, walk - 100) : walk;
  const hits: BoardHit[] = [];
  service.stops.forEach((stopIndex, seq) => {
    if (isExactStop(place, stopIndex)) {
      hits.push({ seq, meters: 0 });
      return;
    }
    const distance = meters(place, stopCoords(stopIndex));
    if (distance <= radius) hits.push({ seq, meters: distance });
  });
  if (hits.some((hit) => hit.meters === 0) || service.mode === "train") return hits;

  const path = pathIndexForService(service.id);
  const alongs = pathAlongStops(service.id);
  if (!path || !alongs?.length) return hits;
  const located = locateOnPath(path, place);
  if (located.dist > radius) return hits;

  let bestSeq = 0;
  let bestDiff = Number.POSITIVE_INFINITY;
  alongs.forEach((along, seq) => {
    const diff = Math.abs(along - located.along);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSeq = seq;
    }
  });
  const stopMeters = hits.find((hit) => hit.seq === bestSeq)?.meters;
  if (stopMeters != null && stopMeters <= located.dist + 15) return hits;
  hits.push({ seq: bestSeq, meters: located.dist, at: located.point });
  return hits;
}

function isVehiclePlace(place: TripPlace) {
  return place.kind === "bus" || place.kind === "train";
}

function sameVehicleService(service: PlannerService, place: TripPlace) {
  if (!isVehiclePlace(place)) return false;
  if (place.serviceId && place.serviceId === service.id) return true;
  return Boolean(place.serviceId && place.serviceId === `${service.code}-${service.direction}`);
}

/**
 * Next stop of the service the traveler is already on. GPS often sits on the road,
 * tens of metres off the stop-to-stop chord, so a tight on-route check would miss
 * the vehicle and the plan would look like a walk-and-wait.
 */
function vehicleBoard(service: PlannerService, place: TripPlace): BoardHit | null {
  const last = service.stops.length - 1;
  if (last < 1) return null;

  const path = pathIndexForService(service.id);
  if (path) {
    const located = locateOnPath(path, place);
    if (located.dist <= 400) {
      let minAlong = 0;
      for (let seq = 0; seq < last; seq += 1) {
        const atStop = locateOnPath(path, stopCoords(service.stops[seq]), Math.max(0, minAlong - 80));
        minAlong = Math.max(minAlong, atStop.along);
        if (atStop.along - located.along < -PASSED_METERS) continue;
        return { seq, meters: 0, aboard: true, approach: Math.max(0, atStop.along - located.along) };
      }
      return null;
    }
  }

  for (let seq = 0; seq <= last; seq += 1) {
    const remaining = metersUntilBoard(service.id, seq, place);
    if (remaining == null) continue;
    return { seq, meters: 0, aboard: true, approach: remaining };
  }

  let nearest: { seq: number; meters: number } | null = null;
  for (let seq = 0; seq < last; seq += 1) {
    const distance = meters(place, stopCoords(service.stops[seq]));
    if (!nearest || distance < nearest.meters) nearest = { seq, meters: distance };
  }
  return nearest ? { seq: nearest.seq, meters: 0, aboard: true, approach: nearest.meters } : null;
}

/** Next stop of the service the traveler is already on, with no walk to board. */
function boardsOf(service: PlannerService, place: TripPlace, walk = WALK_METERS): BoardHit[] {
  if (sameVehicleService(service, place)) {
    const aboard = vehicleBoard(service, place);
    if (aboard) return [aboard];
  }
  return nearby(service, place, walk);
}

function boardedOf(place: TripPlace, hit: BoardHit | { aboard?: boolean; approach?: number }) {
  if (!hit.aboard || !place.plate) return undefined;
  return { plate: place.plate, approachMeters: Math.round(hit.approach ?? 0) };
}

function buildLeg(
  service: PlannerService,
  boardSeq: number,
  alightSeq: number,
  boardAt?: Coordinates,
  alightAt?: Coordinates
): TripLeg {
  const boardIndex = service.stops[boardSeq];
  const alightIndex = service.stops[alightSeq];
  const board = boardAt ?? stopCoords(boardIndex);
  const alight = alightAt ?? stopCoords(alightIndex);
  const stopPath = service.stops
    .slice(boardSeq, alightSeq + 1)
    .map((stopIndex) => stopCoords(stopIndex));
  const shape = pathIndexForService(service.id);
  const path = shape ? slicePathBetween(shape, board, alight) : stopPath;

  return {
    serviceId: service.id,
    lineId: `line-${service.code}`,
    code: service.code,
    directionLabel: service.direction === "I" ? "Ida" : "Vuelta",
    headsign: service.headsign,
    color: service.color,
    boardName: index.stops[boardIndex][1],
    alightName: index.stops[alightIndex][1],
    board,
    alight,
    path,
    rideMeters: polylineMeters(path),
    stopCount: alightSeq - boardSeq,
    boardIndex: boardSeq,
    ...(service.mode === "train" ? { mode: "train" as const } : {}),
  };
}

function polylineMeters(points: Coordinates[]) {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) total += meters(points[i - 1], points[i]);
  return Math.round(total);
}

const alongByLeg = new WeakMap<TripLeg, { from: number; to: number } | null>();

function alongRange(leg: TripLeg) {
  if (alongByLeg.has(leg)) return alongByLeg.get(leg) ?? null;
  const shape = pathIndexForService(leg.serviceId);
  let range: { from: number; to: number } | null = null;
  if (shape) {
    const start = locateOnPath(shape, leg.board);
    const end = locateOnPath(shape, leg.alight, start.along - 12);
    range = { from: start.along, to: end.along };
  }
  alongByLeg.set(leg, range);
  return range;
}

const TRAIN_HEADWAY_S = 900;
const TRAIN_FALLBACK_MPS = 9;

const boardWaitCache = new Map<string, number>();

/**
 * Real wait for the next train that serves this boarding and alighting station, so a line whose
 * trains are hours away (or finished for the day) ranks below one leaving soon. The
 * timetable is not uniform, so a fixed headway ranks trains wrongly.
 */
function trainBoardWait(
  service: PlannerService,
  boardSeq: number,
  alightSeq: number,
  boardWalk: number,
  now: number
) {
  const key = `${service.id}:${boardSeq}:${alightSeq}:${boardWalk}:${Math.floor(now / 30_000)}`;
  const cached = boardWaitCache.get(key);
  if (cached != null) return cached;
  const wait =
    trainWaitSeconds(service.id, boardSeq, alightSeq, boardWalk / WALK_MPS + TRAIN_BOARD_BUFFER_S, now) ??
    CLOSED_PENALTY_S;
  if (boardWaitCache.size > 5_000) boardWaitCache.clear();
  boardWaitCache.set(key, wait);
  return wait;
}

function rideSeconds(leg: TripLeg, profile?: SpeedProfile) {
  if (leg.mode === "train") {
    return (
      typicalTrainSeconds(leg.serviceId, leg.boardIndex, leg.boardIndex + leg.stopCount) ??
      leg.rideMeters / TRAIN_FALLBACK_MPS
    );
  }
  const dwell = Math.max(0, leg.stopCount) * DWELL_S;
  const range = profile ? alongRange(leg) : null;
  if (!profile || !range) return leg.rideMeters / BUS_MPS + dwell;
  return travelSeconds(profile, range.from, range.to, BUS_MPS) + dwell;
}

export function busEtaSeconds(
  remainingMeters: number,
  seenAt?: string,
  now = Date.now(),
  speed = BUS_MPS
) {
  if (!seenAt || !Number.isFinite(Date.parse(seenAt))) {
    return Math.max(0, remainingMeters / speed);
  }
  const lead = projectedLeadMeters(seenAt, now, speed);
  return Math.max(0, (remainingMeters - lead) / speed);
}

/** A bus that gets to the stop this many seconds before you is treated as already gone. */
const MISSED_GRACE_S = 30;

/** Closest bus first: the order in which they will reach the stop. */
function byArrival(buses: ApproachingBus | ApproachingBus[] | null) {
  if (!buses) return [];
  return Array.isArray(buses) ? [...buses].sort((a, b) => a.meters - b.meters) : [buses];
}

/**
 * Times for a plan. `first` and `second` may be every bus approaching the boarding stop of
 * each leg: the ones the traveler cannot reach in time are skipped, and `reporting` is false
 * when none of a leg's buses can be caught.
 */
export function estimatePlanTimes(
  plan: TripPlan,
  first: ApproachingBus | ApproachingBus[] | null,
  second: ApproachingBus | ApproachingBus[] | null = null,
  now = Date.now(),
  speeds: Record<string, SpeedProfile> = {}
): PlanTimes {
  const walkToBoard = plan.boardWalk / WALK_MPS;
  const walkFromAlight = plan.alightWalk / WALK_MPS;
  const clock = santiagoSeconds(now);
  const next = plan.legs[1];
  const trainRide = (leg: TripLeg, readyIn: number) => {
    const ride = nextTrainRide(
      leg.serviceId,
      leg.boardIndex,
      leg.boardIndex + leg.stopCount,
      clock + readyIn,
      now
    );
    return ride
      ? { departIn: ride.departSec - clock, arriveIn: ride.arriveSec - clock, label: ride.label }
      : null;
  };
  let transferPlate: string | null = null;
  let transferAt: number | null = null;
  const remember = (plate: string | null, at: number | null) => {
    transferPlate = plate;
    transferAt = at;
  };
  /**
   * Boarding the second bus of a transfer. Buses on the road now can only vouch for a
   * connection a short time ahead; further out, a line that is in service at that hour
   * counts as running, and the wait is an average headway.
   */
  const connectBus = (leg: TripLeg, elapsed: number) => {
    const speed = approachSpeed(speeds[leg.serviceId], BUS_MPS);
    const hit = byArrival(second)
      .map((bus) => ({ bus, eta: busEtaSeconds(bus.meters, bus.seenAt, now, speed) }))
      .find((item) => item.eta - elapsed >= -MISSED_GRACE_S);
    if (hit) {
      remember(hit.bus.plate, hit.eta);
      return { caught: true, wait: Math.max(0, hit.eta - elapsed) };
    }
    const open = serviceStatusOf(leg.serviceId, new Date(now + elapsed * 1000)).state === "open";
    if (open && elapsed > LIVE_HORIZON_S) {
      const wait = DEFAULT_HEADWAY_S / 2;
      remember(null, elapsed + wait);
      return { caught: true, wait };
    }
    remember(null, null);
    return { caught: false, wait: TRANSFER_BUFFER_S };
  };
  const connectTrain = (leg: TripLeg, elapsed: number) => {
    const ride = trainRide(leg, elapsed + TRAIN_BOARD_BUFFER_S);
    if (!ride) {
      remember(null, null);
      return null;
    }
    const direction = leg.serviceId.endsWith("-R") ? "R" : "I";
    remember(`${leg.code}-${direction}-${ride.label}`, ride.departIn);
    return ride;
  };

  if (plan.boarded) {
    const firstLeg = plan.legs[0];
    const speed = approachSpeed(speeds[firstLeg.serviceId], BUS_MPS);
    const remaining = plan.boarded.remainingMeters;
    const approach =
      firstLeg.mode === "train"
        ? plan.boarded.approachMeters / TRAIN_FALLBACK_MPS
        : busEtaSeconds(plan.boarded.approachMeters, undefined, now, speed);
    let elapsed =
      remaining != null
        ? remaining / (firstLeg.mode === "train" ? TRAIN_FALLBACK_MPS : speed)
        : approach + rideSeconds(firstLeg, speeds[firstLeg.serviceId]);
    let caught = true;
    if (next) {
      elapsed += (plan.transferWalk ?? 0) / WALK_MPS;
      if (next.mode === "train") {
        const nextRide = connectTrain(next, elapsed);
        caught = nextRide != null;
        elapsed = nextRide
          ? nextRide.arriveIn + TRAIN_EXIT_S
          : elapsed + TRANSFER_BUFFER_S + rideSeconds(next);
      } else {
        const connection = connectBus(next, elapsed);
        caught = connection.caught;
        elapsed += connection.wait + rideSeconds(next, speeds[next.serviceId]);
      }
    }
    return {
      plate: plan.boarded.plate,
      waitSeconds: 0,
      leaveInSeconds: null,
      destSeconds: elapsed + walkFromAlight,
      reporting: caught,
      computedAt: now,
      transferPlate,
      transferWaitSeconds: transferAt,
    };
  }

  if (plan.legs[0].mode === "train") {
    const leg = plan.legs[0];
    const ride = trainRide(leg, walkToBoard + TRAIN_BOARD_BUFFER_S);
    const boardAt = ride?.departIn ?? Math.max(walkToBoard, TRAIN_HEADWAY_S);
    let elapsed = ride ? ride.arriveIn + TRAIN_EXIT_S : boardAt + rideSeconds(leg);
    let caught = ride != null;
    if (next) {
      elapsed += (plan.transferWalk ?? 0) / WALK_MPS;
      if (next.mode === "train") {
        const nextRide = connectTrain(next, elapsed);
        caught = caught && nextRide != null;
        elapsed = nextRide
          ? nextRide.arriveIn + TRAIN_EXIT_S
          : elapsed + TRANSFER_BUFFER_S + rideSeconds(next);
      } else {
        const connection = connectBus(next, elapsed);
        caught = caught && connection.caught;
        elapsed += connection.wait + rideSeconds(next, speeds[next.serviceId]);
      }
    }
    return {
      plate: ride ? `${leg.code}-${leg.serviceId.endsWith("-R") ? "R" : "I"}-${ride.label}` : null,
      waitSeconds: ride ? ride.departIn : null,
      leaveInSeconds: ride ? ride.departIn - walkToBoard - TRAIN_BOARD_BUFFER_S : null,
      destSeconds: elapsed + walkFromAlight,
      reporting: caught,
      computedAt: now,
      transferPlate,
      transferWaitSeconds: transferAt,
    };
  }

  const firstProfile = speeds[plan.legs[0].serviceId];
  const firstSpeed = approachSpeed(firstProfile, BUS_MPS);
  const firstEtas = byArrival(first).map((bus) => ({
    bus,
    eta: busEtaSeconds(bus.meters, bus.seenAt, now, firstSpeed),
  }));
  const catchable = firstEtas.find(({ eta }) => eta - walkToBoard >= -MISSED_GRACE_S);
  const wait = catchable?.eta ?? null;
  const boardAt = Math.max(walkToBoard, wait ?? DEFAULT_HEADWAY_S);
  let elapsed = boardAt + rideSeconds(plan.legs[0], firstProfile);
  let secondCaught = next == null;
  if (next?.mode === "train") {
    elapsed += (plan.transferWalk ?? 0) / WALK_MPS;
    const nextRide = connectTrain(next, elapsed);
    secondCaught = nextRide != null;
    elapsed = nextRide
      ? nextRide.arriveIn + TRAIN_EXIT_S
      : elapsed + TRANSFER_BUFFER_S + rideSeconds(next);
  } else if (next) {
    elapsed += (plan.transferWalk ?? 0) / WALK_MPS;
    const connection = connectBus(next, elapsed);
    secondCaught = connection.caught;
    elapsed += connection.wait + rideSeconds(next, speeds[next.serviceId]);
  }
  return {
    plate: catchable?.bus.plate ?? null,
    waitSeconds: wait,
    leaveInSeconds: wait == null ? null : wait - walkToBoard,
    destSeconds: elapsed + walkFromAlight,
    reporting: catchable != null && secondCaught,
    computedAt: now,
    transferPlate,
    transferWaitSeconds: transferAt,
  };
}

const routePoints = new Map<string, Coordinates[]>(
  index.services.map((service) => [service.id, service.stops.map((stopIndex) => stopCoords(stopIndex))])
);

const ON_ROUTE_METERS = 180;
const PASSED_METERS = 40;

const stopAlongOnPath = new Map<string, number[]>();

function pathAlongStops(serviceId: string) {
  const cached = stopAlongOnPath.get(serviceId);
  if (cached) return cached;
  const path = pathIndexForService(serviceId);
  const route = routePoints.get(serviceId);
  if (!path || !route || route.length === 0) return null;
  const along = route.map((point) => locateOnPath(path, point).along);
  stopAlongOnPath.set(serviceId, along);
  return along;
}

function projectSegment(from: Coordinates, to: Coordinates, point: Coordinates) {
  const lat0 = (((from.lat + to.lat) / 2) * Math.PI) / 180;
  const mx = (lng: number) => lng * Math.cos(lat0) * 111_320;
  const my = (lat: number) => lat * 110_540;
  const ax = mx(from.lng);
  const ay = my(from.lat);
  const bx = mx(to.lng);
  const by = my(to.lat);
  const px = mx(point.lng);
  const py = my(point.lat);
  const dx = bx - ax;
  const dy = by - ay;
  const length2 = dx * dx + dy * dy;
  const t =
    length2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / length2));
  return {
    offset: Math.hypot(px - (ax + dx * t), py - (ay + dy * t)),
    along: Math.hypot(dx * t, dy * t),
    length: Math.hypot(dx, dy),
  };
}

/** Metres along the service, or `null` if the fix is too far from the path. */
export function busAlongService(serviceId: string, bus: Coordinates) {
  const path = pathIndexForService(serviceId);
  if (path) {
    const located = locateOnPath(path, bus);
    if (located.dist > ON_ROUTE_METERS) return null;
    return located.along;
  }

  const route = routePoints.get(serviceId);
  if (!route || route.length < 2) return null;

  let traveled = 0;
  let nearestOffset = Number.POSITIVE_INFINITY;
  let nearestAlong = 0;
  for (let index = 0; index < route.length - 1; index += 1) {
    const segment = projectSegment(route[index], route[index + 1], bus);
    if (segment.offset < nearestOffset) {
      nearestOffset = segment.offset;
      nearestAlong = traveled + segment.along;
    }
    traveled += segment.length;
  }

  if (nearestOffset > ON_ROUTE_METERS) return null;
  return nearestAlong;
}

function stopAlongService(serviceId: string, boardIndex: number) {
  const along = pathAlongStops(serviceId);
  if (along && boardIndex >= 0 && boardIndex < along.length) return along[boardIndex];
  const route = routePoints.get(serviceId);
  if (!route || boardIndex < 0 || boardIndex >= route.length) return null;
  let boardAlong = 0;
  for (let index = 0; index < boardIndex; index += 1) {
    boardAlong += meters(route[index], route[index + 1]);
  }
  return boardAlong;
}

export function metersUntilBoard(serviceId: string, boardIndex: number, bus: Coordinates) {
  const along = busAlongService(serviceId, bus);
  const boardAlong = stopAlongService(serviceId, boardIndex);
  if (along == null || boardAlong == null || along > boardAlong + PASSED_METERS) return null;
  return Math.max(0, boardAlong - along);
}

const cumulativeMeters = new Map<string, number[]>();

/** Rough in-bus time between two stops of a service, used only to compare candidates. */
function rideEstimate(service: PlannerService, fromSeq: number, toSeq: number) {
  if (service.mode === "train") {
    const scheduled = typicalTrainSeconds(service.id, fromSeq, toSeq);
    if (scheduled != null) return scheduled;
  }
  let along = cumulativeMeters.get(service.id);
  if (!along) {
    along = [0];
    for (let i = 1; i < service.stops.length; i += 1) {
      along.push(
        along[i - 1] + meters(stopCoords(service.stops[i - 1]), stopCoords(service.stops[i]))
      );
    }
    cumulativeMeters.set(service.id, along);
  }
  return (along[toSeq] - along[fromSeq]) / BUS_MPS + (toSeq - fromSeq) * DWELL_S;
}

/** Candidates compete on estimated seconds, so the cut-offs keep the quickest trips. */
function tripScore(
  boardWalk: number,
  alightWalk: number,
  rideSeconds: number,
  busLead = 0,
  headway = DEFAULT_HEADWAY_S
) {
  // Walking to the first stop overlaps with waiting for the bus, as in estimatePlanTimes.
  // `busLead` is how much later the bus reaches this stop than the earliest stop of the same
  // line the traveler could use: walking ahead never gets on an earlier bus, it only trades
  // walking for riding, so the nearest stop must not lose to a farther one by a technicality.
  // The small walking term breaks ties between lines that share a corridor in favor of the nearest.
  return (
    Math.max(boardWalk / WALK_MPS, headway + busLead) +
    rideSeconds +
    alightWalk / WALK_MPS +
    (boardWalk + alightWalk) * TIE_SECONDS_PER_METER
  );
}

/**
 * Plans within a short walk of both points. When nothing close by is running (an industrial
 * area with no stops, or the lines at hand have stopped for the night) the search widens to
 * a longer walk in one go, so a station and the stops around it compete on trip time.
 */
export function planTrips(from: TripPlace, to: TripPlace, now = Date.now()): TripPlan[] {
  if (meters(from, to) < 200) return [];
  const close = planWithin(from, to, WALK_METERS, now);
  if (close.some((plan) => runsAt(plan, now))) return close;
  const far = planWithin(from, to, MAX_PLAN_WALK_METERS, now);
  return far.length > 0 ? far : close;
}

/** Every leg of the plan is in service when the traveler is expected to board it. */
function runsAt(plan: TripPlan, now: number) {
  return plan.legs.every((leg, position) => !closedAfter(leg.serviceId, position * LATER_LEG_S, now));
}

function isOriginService(from: TripPlace, service: PlannerService) {
  if (!isVehiclePlace(from) || !from.serviceId) return true;
  return sameVehicleService(service, from);
}

function planWithin(from: TripPlace, to: TripPlace, reach: number, now: number): TripPlan[] {
  const directs: { score: number; plan: TripPlan }[] = [];

  index.services.forEach((service) => {
    if (!isOriginService(from, service)) return;
    const boards = boardsOf(service, from, reach);
    const alights = nearby(service, to, reach);
    const earliestBoard = Math.min(...boards.map((hit) => hit.seq));
    let best: {
      score: number;
      walk: number;
      board: number;
      alight: number;
      boardWalk: number;
      alightWalk: number;
      aboard?: boolean;
      approach?: number;
      boardAt?: Coordinates;
      alightAt?: Coordinates;
    } | null = null;

    for (const board of boards) {
      for (const alight of alights) {
        if (alight.seq < board.seq) continue;
        if (alight.seq === board.seq && !board.aboard) continue;
        const boardWalk = Math.round(board.meters);
        const alightWalk = Math.round(alight.meters);
        const walk = boardWalk + alightWalk;
        const train = service.mode === "train";
        const aboard = Boolean(board.aboard);
        const score = tripScore(
          boardWalk,
          alightWalk,
          rideEstimate(service, board.seq, alight.seq),
          aboard || train ? 0 : rideEstimate(service, earliestBoard, board.seq),
          aboard
            ? 0
            : train
              ? trainBoardWait(service, board.seq, alight.seq, boardWalk, now)
              : DEFAULT_HEADWAY_S
        );
        if (!best || score < best.score) {
          best = {
            score,
            walk,
            board: board.seq,
            alight: alight.seq,
            boardWalk,
            alightWalk,
            aboard,
            approach: board.approach,
            boardAt: board.at,
            alightAt: alight.at,
          };
        }
      }
    }

    if (!best) return;
    const leg = buildLeg(service, best.board, best.alight, best.boardAt, best.alightAt);
    directs.push({
      score: best.score,
      plan: {
        id: `direct-${service.id}-${best.board}-${best.alight}`,
        legs: [leg],
        walkMeters: best.walk,
        boardWalk: best.boardWalk,
        alightWalk: best.alightWalk,
        boarded: boardedOf(from, best),
      },
    });
  });

  directs.sort((a, b) => a.score - b.score);
  const seenCodes = new Set<string>();
  const distinct = directs.flatMap(({ plan }) => {
    if (seenCodes.has(plan.legs[0].code)) return [];
    seenCodes.add(plan.legs[0].code);
    return [plan];
  });
  // Besides the quickest lines, keep a few that board right where the traveler is, even
  // when a farther stop saves a little time.
  const directPlans = [
    ...distinct.slice(0, MAX_DIRECT_PLANS),
    ...distinct
      .slice(MAX_DIRECT_PLANS)
      .filter((plan) => plan.boardWalk <= CLOSE_BOARD_METERS)
      .slice(0, MAX_CLOSE_DIRECT_PLANS),
  ];

  const directCodes = new Set(directPlans.map((plan) => plan.legs[0].code));
  // A direct line that leaves a long walk at the end (a train station far from the destination)
  // is still worth combining with a bus for the last stretch.
  const longFinalWalk = new Set(
    directPlans.filter((plan) => plan.alightWalk > LONG_FINAL_WALK_METERS).map((plan) => plan.legs[0].code)
  );
  const alightOptions = index.services.map((service) => nearby(service, to, reach));
  type TransferCandidate = {
    score: number;
    service: PlannerService;
    next: PlannerService;
    boardSeq: number;
    changeSeq: number;
    nextSeq: number;
    alightSeq: number;
    boardWalk: number;
    changeWalk: number;
    alightWalk: number;
    aboard?: boolean;
    approach?: number;
    boardAt?: Coordinates;
    alightAt?: Coordinates;
  };
  const bestTransfers = new Map<string, TransferCandidate>();

  index.services.forEach((service, serviceIndex) => {
    if (!isOriginService(from, service)) return;
    if (directCodes.has(service.code) && !longFinalWalk.has(service.code)) return;
    const boards = boardsOf(service, from, reach)
      .sort((a, b) => a.meters - b.meters)
      .slice(0, MAX_TRANSFER_BOARDS);
    const earliestBoard = Math.min(...boards.map((hit) => hit.seq));

    for (const board of boards) {
      const firstChange = board.aboard ? board.seq : board.seq + 1;
      for (let seq = firstChange; seq < service.stops.length; seq += 1) {
        const changeStop = service.stops[seq];
        // Any stop of another line within a short walk of this intermediate stop can be the change.
        for (const { stop: nextStop, meters: changeMeters } of stopsAround(
          changeStop,
          service.mode === "train" ? STATION_TRANSFER_WALK_METERS : TRANSFER_WALK_METERS
        )) {
          for (const visit of visits.get(nextStop) ?? []) {
            if (visit.service === serviceIndex) continue;
            const next = index.services[visit.service];
            if (next.code === service.code || directCodes.has(next.code)) continue;
            const options = alightOptions[visit.service];
            if (options.length === 0) continue;

            let alight: BoardHit | null = null;
            let alightScore = Number.POSITIVE_INFINITY;
            for (const hit of options) {
              if (hit.seq <= visit.seq) continue;
              const hitScore = hit.meters / WALK_MPS + rideEstimate(next, visit.seq, hit.seq);
              if (hitScore < alightScore) {
                alightScore = hitScore;
                alight = hit;
              }
            }
            if (!alight) continue;

            const boardWalk = Math.round(board.meters);
            const alightWalk = Math.round(alight.meters);
            const changeWalk = Math.round(changeMeters);
            const trainFirst = service.mode === "train";
            const aboard = Boolean(board.aboard);
            const firstWait = aboard
              ? 0
              : trainFirst
                ? trainBoardWait(service, board.seq, seq, boardWalk, now)
                : DEFAULT_HEADWAY_S;
            const score =
              tripScore(
                boardWalk,
                alightWalk,
                rideEstimate(service, board.seq, seq) +
                  rideEstimate(next, visit.seq, alight.seq) +
                  TRANSFER_BUFFER_S +
                  changeWalk / WALK_MPS,
                aboard || trainFirst ? 0 : rideEstimate(service, earliestBoard, board.seq),
                firstWait
              ) +
              changeWalk * TIE_SECONDS_PER_METER;
            const key = `${service.code}>${next.code}`;
            const current = bestTransfers.get(key);
            if (current && current.score <= score) continue;
            // Lines that will have stopped running by the time the traveler gets there sink
            // below the ones that still run, instead of filling the short list of options.
            const boardsIn = Math.max(
              boardWalk / WALK_MPS,
              aboard
                ? 0
                : trainFirst
                  ? firstWait
                  : DEFAULT_HEADWAY_S + rideEstimate(service, earliestBoard, board.seq)
            );
            const changeIn = boardsIn + rideEstimate(service, board.seq, seq) + changeWalk / WALK_MPS;
            const penalty =
              (closedAfter(service.id, boardsIn, now) ? CLOSED_PENALTY_S : 0) +
              (closedAfter(next.id, changeIn + TRANSFER_BUFFER_S, now) ? CLOSED_PENALTY_S : 0);
            const total = score + penalty;
            if (current && current.score <= total) continue;
            bestTransfers.set(key, {
              score: total,
              service,
              next,
              boardSeq: board.seq,
              changeSeq: seq,
              nextSeq: visit.seq,
              alightSeq: alight.seq,
              boardWalk,
              changeWalk,
              alightWalk,
              aboard,
              approach: board.approach,
              boardAt: board.at,
              alightAt: alight.at,
            });
          }
        }
      }
    }
  });

  const transfers = [...bestTransfers.values()]
    .sort((a, b) => a.score - b.score)
    .slice(0, MAX_TRANSFER_PLANS)
    .map((item) => {
      const first = buildLeg(item.service, item.boardSeq, item.changeSeq, item.boardAt);
      const second = buildLeg(item.next, item.nextSeq, item.alightSeq, undefined, item.alightAt);
      return {
        score: item.score,
        plan: {
          id: `transfer-${first.serviceId}-${second.serviceId}-${item.boardSeq}-${item.changeSeq}-${item.nextSeq}`,
          legs: [first, second],
          walkMeters: item.boardWalk + item.changeWalk + item.alightWalk,
          boardWalk: item.boardWalk,
          alightWalk: item.alightWalk,
          transferWalk: item.changeWalk,
          boarded: boardedOf(from, item),
        } satisfies TripPlan,
      };
    });

  const scored = new Map<string, number>();
  directs.forEach(({ plan, score }) => scored.set(plan.id, score));
  transfers.forEach(({ plan, score }) => scored.set(plan.id, score));
  return [...directPlans, ...transfers.map((item) => item.plan)].sort(
    (a, b) => (scored.get(a.id) ?? 0) - (scored.get(b.id) ?? 0)
  );
}
