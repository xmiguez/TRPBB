import type { Coordinates } from "@/lib/types";
import plannerIndex from "@/data/planner-index.json";
import { approachSpeed, travelSeconds, type SpeedProfile } from "@/lib/learned-speed";
import { locateOnPath, slicePathBetween } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";

type StopTuple = [string, string, number, number];

type PlannerService = {
  id: string;
  code: string;
  direction: "I" | "R";
  headsign: string;
  color: string;
  stops: number[];
};

const index = plannerIndex as {
  stops: StopTuple[];
  services: PlannerService[];
};

const WALK_METERS = 500;

export type TripPlace = {
  id: string;
  label: string;
  lat: number;
  lng: number;
  kind?: "address" | "street" | "place" | "stop";
  hint?: string;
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
};

export type TripPlan = {
  id: string;
  legs: TripLeg[];
  walkMeters: number;
  boardWalk: number;
  alightWalk: number;
};

export type ApproachingBus = {
  plate: string;
  meters: number;
  seenAt?: string;
};

export type PlanTimes = {
  plate: string | null;
  waitSeconds: number | null;
  /** How long you can wait before leaving to still catch the bus; negative means you would miss it. */
  leaveInSeconds: number | null;
  destSeconds: number;
};

const visits = new Map<number, { service: number; seq: number }[]>();
index.services.forEach((service, serviceIndex) => {
  service.stops.forEach((stopIndex, seq) => {
    const list = visits.get(stopIndex) ?? [];
    list.push({ service: serviceIndex, seq });
    visits.set(stopIndex, list);
  });
});

function normalize(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const BUS_MPS = 5.5;
const WALK_MPS = 1.3;
const DWELL_S = 10;
const LEAD_SCALE = 0.65;
const MAX_LEAD_S = 60;
const DEFAULT_HEADWAY_S = 360;
const TRANSFER_BUFFER_S = 120;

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
  return place.id.startsWith(`stop:${stopIndex}:`);
}

function nearby(service: PlannerService, place: TripPlace) {
  const exact: { seq: number; meters: number }[] = [];
  const near: { seq: number; meters: number }[] = [];
  service.stops.forEach((stopIndex, seq) => {
    if (isExactStop(place, stopIndex)) {
      exact.push({ seq, meters: 0 });
      return;
    }
    const distance = meters(place, stopCoords(stopIndex));
    if (distance <= WALK_METERS) near.push({ seq, meters: distance });
  });
  return exact.length > 0 ? exact : near;
}

function buildLeg(
  service: PlannerService,
  boardSeq: number,
  alightSeq: number
): TripLeg {
  const boardIndex = service.stops[boardSeq];
  const alightIndex = service.stops[alightSeq];
  const board = stopCoords(boardIndex);
  const alight = stopCoords(alightIndex);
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

function rideSeconds(leg: TripLeg, profile?: SpeedProfile) {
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
  const seen = seenAt ? Date.parse(seenAt) : Number.NaN;
  const age = Number.isFinite(seen) ? Math.max(0, (now - seen) / 1000) : 0;
  const lead = speed * LEAD_SCALE * Math.min(age, MAX_LEAD_S);
  return Math.max(0, (remainingMeters - lead) / speed);
}

export function estimatePlanTimes(
  plan: TripPlan,
  first: ApproachingBus | null,
  second: ApproachingBus | null = null,
  now = Date.now(),
  speeds: Record<string, SpeedProfile> = {}
): PlanTimes {
  const walkToBoard = plan.boardWalk / WALK_MPS;
  const walkFromAlight = plan.alightWalk / WALK_MPS;
  const firstProfile = speeds[plan.legs[0].serviceId];
  const wait = first
    ? busEtaSeconds(first.meters, first.seenAt, now, approachSpeed(firstProfile, BUS_MPS))
    : null;
  const boardAt = Math.max(walkToBoard, wait ?? DEFAULT_HEADWAY_S);
  let elapsed = boardAt + rideSeconds(plan.legs[0], firstProfile);
  const next = plan.legs[1];
  if (next) {
    const nextProfile = speeds[next.serviceId];
    const secondEta = second
      ? busEtaSeconds(second.meters, second.seenAt, now, approachSpeed(nextProfile, BUS_MPS))
      : null;
    elapsed +=
      (secondEta == null ? TRANSFER_BUFFER_S : Math.max(0, secondEta - elapsed)) +
      rideSeconds(next, nextProfile);
  }
  return {
    plate: first?.plate ?? null,
    waitSeconds: wait,
    leaveInSeconds: wait == null ? null : wait - walkToBoard,
    destSeconds: elapsed + walkFromAlight,
  };
}

const routePoints = new Map<string, Coordinates[]>(
  index.services.map((service) => [service.id, service.stops.map((stopIndex) => stopCoords(stopIndex))])
);

const ON_ROUTE_METERS = 160;
const PASSED_METERS = 40;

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

export function metersUntilBoard(serviceId: string, boardIndex: number, bus: Coordinates) {
  const route = routePoints.get(serviceId);
  if (!route || boardIndex < 0 || boardIndex >= route.length) return null;

  let boardAlong = 0;
  for (let index = 0; index < boardIndex; index += 1) {
    boardAlong += meters(route[index], route[index + 1]);
  }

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

  if (nearestOffset > ON_ROUTE_METERS || nearestAlong > boardAlong + PASSED_METERS) return null;
  return Math.max(0, boardAlong - nearestAlong);
}

export function planTrips(from: TripPlace, to: TripPlace): TripPlan[] {
  if (meters(from, to) < 200) return [];

  const directs: { score: number; plan: TripPlan }[] = [];

  index.services.forEach((service) => {
    const boards = nearby(service, from);
    const alights = nearby(service, to);
    let best: {
      score: number;
      walk: number;
      board: number;
      alight: number;
      boardWalk: number;
      alightWalk: number;
    } | null = null;

    for (const board of boards) {
      for (const alight of alights) {
        if (alight.seq <= board.seq) continue;
        const boardWalk = Math.round(board.meters);
        const alightWalk = Math.round(alight.meters);
        const walk = boardWalk + alightWalk;
        const score = walk + (alight.seq - board.seq) * 35;
        if (!best || score < best.score) {
          best = { score, walk, board: board.seq, alight: alight.seq, boardWalk, alightWalk };
        }
      }
    }

    if (!best) return;
    const leg = buildLeg(service, best.board, best.alight);
    directs.push({
      score: best.score,
      plan: {
        id: `direct-${service.id}-${best.board}-${best.alight}`,
        legs: [leg],
        walkMeters: best.walk,
        boardWalk: best.boardWalk,
        alightWalk: best.alightWalk,
      },
    });
  });

  directs.sort((a, b) => a.score - b.score);
  const seenCodes = new Set<string>();
  const directPlans = directs.flatMap(({ plan }) => {
    if (seenCodes.has(plan.legs[0].code)) return [];
    seenCodes.add(plan.legs[0].code);
    return [plan];
  }).slice(0, 5);

  if (directPlans.length >= 2) return directPlans;

  const alightOptions = index.services.map((service) => nearby(service, to));
  const bestTransfers = new Map<string, { score: number; plan: TripPlan }>();

  index.services.forEach((service, serviceIndex) => {
    const boards = nearby(service, from);
    if (!boards.length) return;
    const board = boards.reduce((best, hit) => (hit.meters < best.meters ? hit : best));

    for (let seq = board.seq + 1; seq < service.stops.length - 1; seq += 1) {
      const stopIndex = service.stops[seq];
      for (const visit of visits.get(stopIndex) ?? []) {
        if (visit.service === serviceIndex) continue;
        const next = index.services[visit.service];
        if (next.code === service.code) continue;
        const alight = alightOptions[visit.service]
          .filter((hit) => hit.seq > visit.seq)
          .reduce<{ seq: number; meters: number } | null>(
            (best, hit) => (!best || hit.meters < best.meters ? hit : best),
            null
          );
        if (!alight) continue;

        const key = `${service.code}>${next.code}`;
        const boardWalk = Math.round(board.meters);
        const alightWalk = Math.round(alight.meters);
        const walk = boardWalk + alightWalk;
        const score =
          walk + (seq - board.seq) * 35 + (alight.seq - visit.seq) * 35 + 220;
        const current = bestTransfers.get(key);
        if (current && current.score <= score) continue;

        const first = buildLeg(service, board.seq, seq);
        const second = buildLeg(next, visit.seq, alight.seq);
        bestTransfers.set(key, {
          score,
          plan: {
            id: `transfer-${first.serviceId}-${second.serviceId}-${seq}`,
            legs: [first, second],
            walkMeters: walk,
            boardWalk,
            alightWalk,
          },
        });
      }
    }
  });

  const transferPlans = [...bestTransfers.values()]
    .sort((a, b) => a.score - b.score)
    .slice(0, 3)
    .map((item) => item.plan);

  return [...directPlans, ...transferPlans].slice(0, 6);
}
