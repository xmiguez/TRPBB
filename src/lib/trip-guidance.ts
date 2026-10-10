import { buildPathIndex, locateOnPath, metersBetween } from "@/lib/predict-bus";
import {
  TRAIN_BOARD_BUFFER_S,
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

const BOARD_RADIUS_M = 45;
const ALIGHT_RADIUS_M = 70;
const DEST_RADIUS_M = 40;
const RIDE_START_M = 120;
const ON_PATH_M = 60;
const MAX_ACCURACY_M = 120;

export function initialGuideState(plan: TripPlan): GuideState {
  return { planId: plan.id, legIndex: 0, phase: plan.boarded ? "riding" : "toBoard" };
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
  if (fix.accuracy > MAX_ACCURACY_M) return state;
  let current = state;
  for (let step = 0; step < 6; step += 1) {
    const leg = plan.legs[current.legIndex];
    if (!leg || current.phase === "arrived") break;
    let next: GuideState | null = null;

    if (current.phase === "toBoard") {
      const onRide = rideProgress(leg, fix);
      if (metersBetween(fix, leg.board) <= BOARD_RADIUS_M) next = { ...current, phase: "waiting" };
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

function probeFromFix(leg: TripLeg, fix: GuideFix, now: number): LiveBus {
  return {
    plate: "yo",
    lat: fix.lat,
    lng: fix.lng,
    bearing: 0,
    seenAt: new Date(now).toISOString(),
    direction: leg.serviceId.endsWith("-R") ? "R" : "I",
  };
}

/** Stop-by-stop progress of the current ride, preferring the live vehicle. */
export function ridingProgress(
  state: GuideState,
  plan: TripPlan,
  fix: GuideFix | null,
  vehicle: LiveBus | null,
  now: number
): StopProgress[] | null {
  if (state.phase !== "riding" && state.phase !== "waiting") return null;
  const leg = plan.legs[state.legIndex];
  if (!leg) return null;
  const probe = vehicle ?? (fix ? probeFromFix(leg, fix, now) : null);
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

export function describeGuide(
  state: GuideState,
  plan: TripPlan,
  destination: TripPlace,
  fix: GuideFix | null,
  times: PlanTimes | null,
  now: number,
  vehicle: LiveBus | null = null
): Guidance {
  const leg = plan.legs[state.legIndex];
  const train = leg?.mode === "train";
  const vehicleWord = train ? "tren" : "micro";
  const ridingFix = vehicle ? { lat: vehicle.lat, lng: vehicle.lng } : fix;
  const canLocate =
    Boolean(fix) || Boolean(vehicle && (state.phase === "riding" || state.phase === "waiting"));

  if (state.phase === "arrived") {
    return { title: "Llegaste a tu destino", detail: destination.label, tone: "ok" };
  }
  if (!canLocate) {
    return { title: "Buscando tu ubicación…", detail: "Activa el GPS para seguir el viaje", tone: "info" };
  }

  if (state.phase === "toBoard") {
    if (!fix) {
      return { title: "Buscando tu ubicación…", detail: "Activa el GPS para seguir el viaje", tone: "info" };
    }
    const meters = Math.round(metersBetween(fix, leg.board));
    const transfer = state.legIndex > 0;
    let detail = `${meters} m · ${minutes(meters)} min a pie`;
    let tone: Guidance["tone"] = "info";
    const ahead = !transfer && times?.waitSeconds != null;
    if (ahead) {
      const left = times.waitSeconds! - (now - times.computedAt) / 1000;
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
        detail += ` · ${vehicleWord} ${waitText(left)}`;
        tone = "ok";
      }
    }
    return {
      title: `${transfer ? "Camina al cambio" : "Camina a"} ${leg.boardName}`,
      detail,
      tone,
    };
  }

  if (state.phase === "waiting") {
    const left =
      state.legIndex === 0 && times?.waitSeconds != null
        ? times.waitSeconds - (now - times.computedAt) / 1000
        : null;
    return {
      title: `Espera ${leg.code} en ${leg.boardName}`,
      detail:
        left != null
          ? left < 20
            ? `${train ? "El tren" : "La micro"} está llegando`
            : `${train ? "Sale" : "Llega"} ${waitText(left)}`
          : `Hacia ${leg.headsign}`,
      tone: left != null && left < 60 ? "warn" : "info",
    };
  }

  if (state.phase === "riding") {
    const progress = ridingProgress(state, plan, fix, vehicle, now);
    const stops = liveLegStops(leg);
    const next = nextStopOf(progress ?? undefined);
    const nextName = next ? stops.find((stop) => stop.id === next.stopId)?.name : null;
    const remaining = progress ? progress.filter((item) => item.state !== "passed").length : null;
    const here = ridingFix ?? fix ?? leg.alight;
    const meters = Math.round(metersBetween(here, leg.alight));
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
  const meters = Math.round(metersBetween(walkHere ?? destination, destination));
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
