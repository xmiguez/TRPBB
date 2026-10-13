import { buildPathIndex, locateOnPath, metersBetween, projectedOnPath } from "@/lib/predict-bus";
import {
  TRAIN_BOARD_BUFFER_S,
  busEtaSeconds,
  walkSeconds,
  type PlanTimes,
  type TripLeg,
  type TripPlace,
  type TripPlan,
} from "@/lib/plan-trip";
import { liveLegProgress, liveLegStops, nextStopOf, type StopProgress } from "@/lib/stop-eta";
import type { LiveBus } from "@/lib/types";

export type GuidePhase = "toBoard" | "waiting" | "riding" | "toDest" | "arrived";
export type GuideState = { planId: string; legIndex: number; phase: GuidePhase };
export type GuideFix = { lat: number; lng: number; accuracy: number };

export type Guidance = {
  title: string;
  detail: string;
  tone: "info" | "ok" | "warn" | "alert";
};

const BOARD_RADIUS_M = 50;
const ALIGHT_RADIUS_M = 70;
const DEST_RADIUS_M = 40;
const RIDE_START_M = 120;
const ON_PATH_M = 60;
const MAX_ACCURACY_M = 120;
const ARRIVING_M = 120;
const ARRIVING_S = 25;

export function initialGuideState(plan: TripPlan): GuideState {
  const atBoard = !plan.boarded && plan.boardWalk <= BOARD_RADIUS_M;
  return {
    planId: plan.id,
    legIndex: 0,
    phase: plan.boarded ? "riding" : atBoard ? "waiting" : "toBoard",
  };
}

function atBoardStop(leg: TripLeg, fix: GuideFix) {
  return metersBetween(fix, leg.board) <= BOARD_RADIUS_M;
}

const pathCache = new WeakMap<TripLeg, ReturnType<typeof buildPathIndex>>();
function legPath(leg: TripLeg) {
  if (!pathCache.has(leg)) pathCache.set(leg, buildPathIndex(leg.path));
  return pathCache.get(leg) ?? null;
}

/** Moves the guide forward from where the traveller is; it never goes back. */
export function advanceGuide(
  state: GuideState,
  plan: TripPlan,
  destination: TripPlace,
  fix: GuideFix
): GuideState {
  const first = plan.legs[state.legIndex];
  // GPS within 50 m of the board stop counts as having arrived, even if the
  // reading is coarse (Safari Mac Wi-Fi often reports a large accuracy).
  if (state.phase === "toBoard" && first && atBoardStop(first, fix)) {
    state = { ...state, phase: "waiting" };
  }
  if (fix.accuracy > MAX_ACCURACY_M) return state;
  let current = state;
  for (let step = 0; step < 6; step += 1) {
    const leg = plan.legs[current.legIndex];
    if (!leg || current.phase === "arrived") break;
    let next: GuideState | null = null;

    if (current.phase === "toBoard") {
      const onRide = rideProgress(leg, fix);
      if (atBoardStop(leg, fix)) next = { ...current, phase: "waiting" };
      else if (onRide) next = { ...current, phase: "riding" };
    } else if (current.phase === "waiting") {
      if (rideProgress(leg, fix)) next = { ...current, phase: "riding" };
    } else if (current.phase === "riding") {
      if (metersBetween(fix, leg.alight) <= ALIGHT_RADIUS_M) {
        next =
          current.legIndex >= plan.legs.length - 1
            ? { ...current, phase: "toDest" }
            : { ...current, legIndex: current.legIndex + 1, phase: "toBoard" };
      }
    } else if (current.phase === "toDest") {
      if (metersBetween(fix, destination) <= DEST_RADIUS_M) next = { ...current, phase: "arrived" };
    }

    if (!next) break;
    current = next;
  }
  return current;
}

/**
 * The train chosen when the trip started stays the one to catch. Standing at the
 * station does not move the phone onto the tracks, so once that departure time
 * arrives the guide boards it instead of looking up a later train.
 */
export function advanceCommittedTrain(
  state: GuideState,
  plan: TripPlan,
  times: PlanTimes | null,
  now: number
): GuideState {
  if (state.phase !== "waiting" || state.legIndex !== 0) return state;
  const leg = plan.legs[0];
  if (!leg || leg.mode !== "train" || times?.waitSeconds == null) return state;
  const left = times.waitSeconds - (now - times.computedAt) / 1000;
  if (left > 0) return state;
  return { ...state, phase: "riding" };
}

function rideProgress(leg: TripLeg, fix: GuideFix) {
  const path = legPath(leg);
  if (!path) return false;
  const located = locateOnPath(path, fix);
  return located.dist <= ON_PATH_M && located.along >= RIDE_START_M;
}

/** A phone fix posed as a vehicle, so route progress can be measured from the traveller. */
export function travellerProbe(
  fix: { lat: number; lng: number },
  serviceId?: string | null,
  now = Date.now()
): LiveBus {
  return {
    plate: "yo",
    lat: fix.lat,
    lng: fix.lng,
    bearing: 0,
    seenAt: new Date(now).toISOString(),
    direction: serviceId?.endsWith("-R") ? "R" : "I",
  };
}

function probeFromFix(leg: TripLeg, fix: GuideFix, now: number): LiveBus {
  return travellerProbe(fix, leg.serviceId, now);
}

/** Stop-by-stop progress of the current ride, preferring the live vehicle. */
export function ridingProgress(
  state: GuideState,
  plan: TripPlan,
  fix: GuideFix | null,
  vehicle: LiveBus | null,
  now: number,
  locateOnUser = false
): StopProgress[] | null {
  if (state.phase !== "riding" && state.phase !== "waiting") return null;
  const leg = plan.legs[state.legIndex];
  if (!leg) return null;
  const probe = locateOnUser
    ? fix
      ? probeFromFix(leg, fix, now)
      : null
    : (vehicle ?? (fix ? probeFromFix(leg, fix, now) : null));
  return liveLegProgress(leg, probe, now);
}

function minutes(meters: number) {
  return Math.max(1, Math.round(walkSeconds(meters) / 60));
}

function waitText(seconds: number) {
  const mins = Math.round(seconds / 60);
  if (mins < 1) return "ahora";
  return `en ${mins} min`;
}

/**
 * Seconds until the committed vehicle reaches the board stop. A live bus wins
 * over the countdown frozen when the trip started, so a micro still far away
 * is not announced as "llegando". Negative means it already passed.
 */
function waitLeft(
  leg: TripLeg,
  times: PlanTimes | null,
  now: number,
  vehicle: LiveBus | null
): number | null {
  if (leg.mode !== "train") {
    const live = liveBoardWait(leg, vehicle, now);
    if (live != null) return live;
  }
  if (times?.waitSeconds == null) return null;
  return times.waitSeconds - (now - times.computedAt) / 1000;
}

function liveBoardWait(leg: TripLeg, vehicle: LiveBus | null, now: number): number | null {
  if (!vehicle) return null;
  const path = legPath(leg);
  if (path) {
    const located = projectedOnPath(path, vehicle, now);
    const board = locateOnPath(path, leg.board);
    if (located.dist <= 180 && board.dist <= 80) {
      const remaining = board.along - located.along;
      if (remaining < -ARRIVING_M) return remaining / 5.5;
      if (remaining <= ARRIVING_M) return 0;
      return busEtaSeconds(remaining);
    }
  }
  const meters = metersBetween(vehicle, leg.board);
  if (meters <= ARRIVING_M) return 0;
  return busEtaSeconds(meters, vehicle.seenAt, now);
}

function transferDue(times: PlanTimes | null, now: number) {
  if (times?.transferWaitSeconds == null) return null;
  return times.transferWaitSeconds - (now - times.computedAt) / 1000;
}

function waitDetail(left: number | null, train: boolean, headsign: string) {
  if (left == null) return `Hacia ${headsign}`;
  if (left < -ARRIVING_S) return train ? "Ese tren ya salió" : "La micro ya pasó este paradero";
  if (left < ARRIVING_S) return train ? "El tren está llegando" : "La micro está llegando";
  return `${train ? "Sale" : "Llega"} ${waitText(left)}`;
}

export function describeGuide(
  state: GuideState,
  plan: TripPlan,
  destination: TripPlace,
  fix: GuideFix | null,
  times: PlanTimes | null,
  now: number,
  vehicle: LiveBus | null = null,
  locateOnUser = false
): Guidance {
  const leg = plan.legs[state.legIndex];
  const train = leg?.mode === "train";
  const vehicleWord = train ? "tren" : "micro";
  const ridingFix = !locateOnUser && vehicle ? { lat: vehicle.lat, lng: vehicle.lng } : fix;
  const boardMeters = fix ? metersBetween(fix, leg.board) : plan.boardWalk;
  const phase =
    state.phase === "toBoard" && boardMeters <= BOARD_RADIUS_M ? "waiting" : state.phase;

  if (phase === "arrived") {
    return { title: "Llegaste a tu destino", detail: destination.label, tone: "ok" };
  }

  if (phase === "toBoard") {
    const meters = Math.round(fix ? metersBetween(fix, leg.board) : plan.boardWalk);
    const transfer = state.legIndex > 0;
    let detail = `${meters} m · ${minutes(meters)} min a pie`;
    let tone: Guidance["tone"] = "info";
    const left = transfer ? transferDue(times, now) : waitLeft(leg, times, now, vehicle);
    if (left != null) {
      const slack = left - walkSeconds(meters) - (train ? TRAIN_BOARD_BUFFER_S : 0);
      if (slack < -30) {
        detail += train ? " · no alcanzas este tren" : " · no alcanzas esta micro";
        tone = "alert";
      } else if (slack < 20) {
        detail += " · apura el paso";
        tone = "alert";
      } else if (slack < 120) {
        detail += " · justo a tiempo";
        tone = "warn";
      } else {
        const which = transfer && times?.transferPlate ? times.transferPlate : vehicleWord;
        detail += ` · ${which} ${waitText(left)}`;
        tone = "ok";
      }
    }
    return {
      title: `${transfer ? "Camina al cambio" : "Camina a"} ${leg.boardName}`,
      detail,
      tone,
    };
  }

  if (phase === "waiting") {
    const left = state.legIndex === 0 ? waitLeft(leg, times, now, vehicle) : transferDue(times, now);
    const plate = state.legIndex > 0 ? times?.transferPlate : null;
    return {
      title: `Espera ${leg.code} en ${leg.boardName}`,
      detail: [plate, waitDetail(left, train, leg.headsign)].filter(Boolean).join(" · "),
      tone: left != null && left < 60 ? "warn" : "info",
    };
  }

  if (phase === "riding") {
    const progress = ridingProgress(state, plan, fix, vehicle, now, locateOnUser);
    const stops = liveLegStops(leg);
    const next = nextStopOf(progress ?? undefined);
    const nextName = next ? stops.find((stop) => stop.id === next.stopId)?.name : null;
    const remaining = progress ? progress.filter((item) => item.state !== "passed").length : null;
    const here = ridingFix ?? fix;
    const meters = Math.round(here ? metersBetween(here, leg.alight) : leg.rideMeters);
    const parts: string[] = [];
    if (remaining != null && remaining > 0) {
      parts.push(remaining === 1 ? "bajas en la próxima parada" : `faltan ${remaining} paradas`);
    } else {
      parts.push(`faltan ${meters} m`);
    }
    if (nextName && remaining !== 1) {
      parts.push(`próxima: ${nextName}${next?.label ? ` · ${next.label}` : ""}`);
    }
    return {
      title: `Baja en ${leg.alightName}`,
      detail: parts.join(" · "),
      tone: remaining === 1 || meters < 250 ? "warn" : "info",
    };
  }

  const walkHere = fix ?? ridingFix;
  const meters = Math.round(walkHere ? metersBetween(walkHere, destination) : plan.alightWalk);
  return {
    title: "Camina a tu destino",
    detail: `${meters} m · ${minutes(meters)} min a pie`,
    tone: "info",
  };
}

export type GuideStep = { key: string; label: string; status: "done" | "current" | "pending" };

function walkStatus(
  state: GuideState,
  index: number,
  kind: "board" | "alight"
): GuideStep["status"] {
  if (state.phase === "arrived") return "done";
  if (kind === "alight") return state.phase === "toDest" ? "current" : "pending";
  if (index < state.legIndex) return "done";
  if (index > state.legIndex) return "pending";
  if (state.phase === "toDest") return "done";
  return state.phase === "toBoard" ? "current" : "done";
}

function rideStatus(state: GuideState, index: number): GuideStep["status"] {
  if (state.phase === "arrived" || state.phase === "toDest") return "done";
  if (index < state.legIndex) return "done";
  if (index > state.legIndex) return "pending";
  return state.phase === "toBoard" ? "pending" : "current";
}

function stopStatus(item: StopProgress): GuideStep["status"] {
  if (item.state === "passed") return "done";
  if (item.state === "next" || item.state === "arriving") return "current";
  return "pending";
}

/** The itinerary as a checklist, with the traveller's progress marked. */
export function guideSteps(
  state: GuideState,
  plan: TripPlan,
  destination: TripPlace,
  rideProgress: StopProgress[] | null = null
): GuideStep[] {
  const items: GuideStep[] = [];
  plan.legs.forEach((leg, index) => {
    const walk = index === 0 ? plan.boardWalk : (plan.transferWalk ?? 0);
    if (walk >= 25) {
      items.push({
        key: `walk-${index}`,
        label: index === 0 ? `Camina a ${leg.boardName}` : `Cambio a ${leg.boardName}`,
        status: walkStatus(state, index, "board"),
      });
    }

    const expand =
      index === state.legIndex &&
      (state.phase === "riding" || state.phase === "waiting") &&
      rideProgress &&
      rideProgress.length > 0;
    if (expand) {
      const stops = liveLegStops(leg);
      rideProgress.forEach((item, stopIndex) => {
        const name = stops[stopIndex]?.name ?? item.stopId;
        const alight = stopIndex === rideProgress.length - 1;
        items.push({
          key: `stop-${index}-${item.stopId}-${stopIndex}`,
          label: alight ? `Baja en ${name}` : name,
          status: stopStatus(item),
        });
      });
    } else {
      items.push({
        key: `ride-${index}`,
        label: `${leg.code} hasta ${leg.alightName}`,
        status: rideStatus(state, index),
      });
    }
  });
  if (plan.alightWalk >= 25) {
    items.push({
      key: "final",
      label: `Camina a ${destination.label}`,
      status: walkStatus(state, plan.legs.length - 1, "alight"),
    });
  }
  return items;
}
