import timetable from "@/data/biotren-timetable.json";
import { buildPathIndex, locateOnPath, pointAlongPath, type PathIndex } from "@/lib/predict-bus";
import { BUS_LINES } from "@/lib/routes";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";

type DayKind = "L-V" | "S" | "D";
type Train = {
  days: DayKind[];
  /** Minutes after midnight at each station of the direction (arrival / departure). */
  a: (number | null)[];
  d: (number | null)[];
};

/**
 * EFE no publica posiciones GPS del Biotren. Los trenes se ubican con el
 * itinerario oficial (hora de llegada y salida en cada estación, de mibiotren.cl):
 * entre dos estaciones el tren avanza por la vía en proporción al tiempo.
 * Es una posición estimada, no un GPS.
 */
const TIMETABLE = timetable as Record<string, Record<"I" | "R", Train[]>>;

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Santiago",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

/**
 * Chilean public holidays (yyyy-mm-dd): the Biotren runs its Sunday timetable on them.
 * Update each year from the official calendar; a date missing here is read as a normal day.
 */
const HOLIDAYS = new Set([
  "2026-10-12",
  "2026-10-31",
  "2026-11-01",
  "2026-12-08",
  "2026-12-25",
  "2027-01-01",
]);

function santiagoNow(at: number) {
  const parts = Object.fromEntries(clock.formatToParts(at).map((part) => [part.type, part.value]));
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  // A holiday on a weekday follows the Sunday timetable; Saturdays keep their own.
  const day: DayKind =
    parts.weekday === "Sat"
      ? "S"
      : parts.weekday === "Sun" || HOLIDAYS.has(dateKey)
        ? "D"
        : "L-V";
  const seconds = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  return { day, seconds };
}

type Geometry = { path: PathIndex; along: number[] };
const geometryCache = new Map<string, Geometry | null>();

function geometryOf(variant: RouteVariant): Geometry | null {
  if (geometryCache.has(variant.id)) return geometryCache.get(variant.id) ?? null;
  const path = buildPathIndex(variant.path);
  let geometry: Geometry | null = null;
  if (path) {
    let previous = 0;
    const along = variant.landmarks.map((landmark) => {
      const found = locateOnPath(path, landmark.coordinates, Math.max(0, previous - 5)).along;
      previous = Math.max(previous, found);
      return found;
    });
    geometry = { path, along };
  }
  geometryCache.set(variant.id, geometry);
  return geometry;
}

const label = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

const MIN_DWELL_S = 60;

/**
 * The official departure is the latest moment a train starts moving again, so every
 * station stop lasts at least MIN_DWELL_S: the train is already there a minute before it
 * leaves, and leaves exactly at the published time.
 */
function trainEvents(train: Train, along: number[]) {
  const events: { at: number; along: number }[] = [];
  train.a.forEach((arrival, index) => {
    const departure = train.d[index];
    if (arrival != null) {
      let at = arrival * 60;
      if (departure != null) at = Math.min(at, departure * 60 - MIN_DWELL_S);
      const previous = events[events.length - 1]?.at ?? -Infinity;
      events.push({ at: Math.max(at, previous), along: along[index] });
    }
    if (departure != null) events.push({ at: departure * 60, along: along[index] });
  });
  return events;
}

export function scheduledTrains(line: BusLine, at = Date.now()): LiveBus[] {
  const plan = TIMETABLE[line.code];
  if (!plan) return [];
  const { day, seconds } = santiagoNow(at);
  const trains: LiveBus[] = [];

  for (const variant of line.variants) {
    const direction = variant.id.endsWith("-R") ? "R" : "I";
    const geometry = geometryOf(variant);
    if (!geometry) continue;

    for (const train of plan[direction]) {
      if (!train.days.includes(day)) continue;
      const events = trainEvents(train, geometry.along);
      if (events.length < 2 || seconds < events[0].at || seconds > events[events.length - 1].at) continue;

      let index = 1;
      while (index < events.length - 1 && events[index].at < seconds) index += 1;
      const from = events[index - 1];
      const to = events[index];
      const span = to.at - from.at || 1;
      const progress = Math.min(1, Math.max(0, (seconds - from.at) / span));
      const placed = pointAlongPath(geometry.path, from.along + (to.along - from.along) * progress);
      const start = train.d.find((m) => m != null) ?? train.a.find((m) => m != null) ?? 0;

      trains.push({
        plate: `${line.code}-${direction}-${label(start)}`,
        lat: placed.point.lat,
        lng: placed.point.lng,
        bearing: placed.heading,
        seenAt: new Date(at).toISOString(),
        direction,
        code: line.code,
        color: line.color,
        lineId: line.id,
        operator: line.operator,
        estimated: true,
      });
    }
  }
  return trains;
}

export type StationPassage = {
  lineCode: string;
  color: string;
  direction: "I" | "R";
  headsign: string;
  /** Epoch ms; null when the train does not arrive (origin) or leave (terminal) here. */
  arrivalAt: number | null;
  departureAt: number | null;
};

export function trainStationName(stopId: string) {
  for (const line of BUS_LINES) {
    if (line.mode !== "train") continue;
    for (const variant of line.variants) {
      const landmark = variant.landmarks.find((item) => item.id === stopId);
      if (landmark) return { line, name: landmark.name };
    }
  }
  return null;
}

export function stationPassages(stopId: string, now = Date.now(), limit = 6): StationPassage[] {
  const found = trainStationName(stopId);
  if (!found) return [];
  const { day, seconds } = santiagoNow(now);
  const passages: StationPassage[] = [];
  const toEpoch = (minutes: number | null) =>
    minutes == null ? null : now + (minutes * 60 - seconds) * 1000;

  for (const line of BUS_LINES) {
    if (line.mode !== "train") continue;
    const plan = TIMETABLE[line.code];
    if (!plan) continue;
    for (const variant of line.variants) {
      const index = variant.landmarks.findIndex((item) => item.name === found.name);
      if (index < 0) continue;
      const direction = variant.id.endsWith("-R") ? "R" : "I";
      for (const train of plan[direction]) {
        if (!train.days.includes(day)) continue;
        const arrival = train.a[index];
        const departure = train.d[index];
        const last = departure ?? arrival;
        if (last == null || last * 60 < seconds - 30) continue;
        passages.push({
          lineCode: line.code,
          color: line.color,
          direction,
          headsign: variant.destination,
          arrivalAt: toEpoch(arrival),
          departureAt: toEpoch(departure),
        });
      }
    }
  }
  const key = (passage: StationPassage) => passage.arrivalAt ?? passage.departureAt ?? 0;
  return passages.sort((a, b) => key(a) - key(b)).slice(0, limit);
}

export function isTrainService(serviceId: string) {
  return /^L\d+-[IR]$/.test(serviceId) && trainServiceExists(serviceId);
}

function trainServiceExists(serviceId: string) {
  const [code, direction] = serviceId.split("-");
  return Boolean(TIMETABLE[code]?.[direction as "I" | "R"]);
}

export function santiagoSeconds(at = Date.now()) {
  return santiagoNow(at).seconds;
}

/** Stations of every train service, in the order of each direction (the planner's stops). */
export function trainServices() {
  return BUS_LINES.filter((line) => line.mode === "train").flatMap((line) =>
    line.variants.map((variant) => ({
      id: variant.id,
      code: line.code,
      direction: (variant.id.endsWith("-R") ? "R" : "I") as "I" | "R",
      headsign: variant.destination,
      color: line.color,
      stations: variant.landmarks,
    }))
  );
}

function trainsOf(serviceId: string) {
  const [code, direction] = serviceId.split("-");
  return TIMETABLE[code]?.[direction as "I" | "R"] ?? [];
}

/** First train after `readyAtSec` (seconds since midnight, Santiago) that goes from one station to another. */
export function nextTrainRide(
  serviceId: string,
  boardSeq: number,
  alightSeq: number,
  readyAtSec: number,
  at = Date.now()
) {
  const { day } = santiagoNow(at);
  let best: { departSec: number; arriveSec: number; label: string } | null = null;
  for (const train of trainsOf(serviceId)) {
    if (!train.days.includes(day)) continue;
    const departure = train.d[boardSeq];
    const arrival = train.a[alightSeq];
    if (departure == null || arrival == null || departure * 60 < readyAtSec) continue;
    if (!best || departure * 60 < best.departSec) {
      const start = train.d.find((m) => m != null) ?? departure;
      best = { departSec: departure * 60, arriveSec: arrival * 60, label: label(start) };
    }
  }
  return best;
}

/**
 * Seconds from `at` until the next train leaves `boardSeq` toward `alightSeq`, for a traveler who
 * is ready `readyInSec` from now. Null when no train is left that day.
 */
export function trainWaitSeconds(
  serviceId: string,
  boardSeq: number,
  alightSeq: number,
  readyInSec: number,
  at = Date.now()
) {
  const { seconds } = santiagoNow(at);
  const ride = nextTrainRide(serviceId, boardSeq, alightSeq, seconds + readyInSec, at);
  return ride ? ride.departSec - seconds : null;
}

const DAY_WINDOWS: [DayKind, string][] = [
  ["L-V", "Lun–Vie"],
  ["S", "Sáb"],
  ["D", "Dom"],
];

/** Service windows ("Lun–Vie 06:20–22:48 · …") taken from the real timetable of a train direction. */
export function trainSchedule(serviceId: string) {
  const trains = trainsOf(serviceId);
  if (trains.length === 0) return null;
  const parts: string[] = [];
  for (const [kind, name] of DAY_WINDOWS) {
    let start = Infinity;
    let end = -Infinity;
    for (const train of trains) {
      if (!train.days.includes(kind)) continue;
      for (const minute of [...train.a, ...train.d]) {
        if (minute == null) continue;
        start = Math.min(start, minute);
        end = Math.max(end, minute);
      }
    }
    if (Number.isFinite(start)) parts.push(`${name} ${label(start)}–${label(end)}`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Ride time of a typical full run, used to compare trains with buses before a departure is known. */
export function typicalTrainSeconds(serviceId: string, fromSeq: number, toSeq: number) {
  for (const train of trainsOf(serviceId)) {
    const departure = train.d[fromSeq];
    const arrival = train.a[toSeq];
    if (train.days.includes("L-V") && departure != null && arrival != null) {
      return (arrival - departure) * 60;
    }
  }
  return null;
}
