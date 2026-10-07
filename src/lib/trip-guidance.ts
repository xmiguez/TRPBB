import { orderedStopsOfService } from "@/lib/map-stops";
import { buildPathIndex, locateOnPath, metersBetween } from "@/lib/predict-bus";
import { walkSeconds, type PlanTimes, type TripLeg, type TripPlace, type TripPlan } from "@/lib/plan-trip";
import { nextStopOf, progressAtStops } from "@/lib/stop-eta";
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
  return { planId: plan.id, legIndex: 0, phase: "toBoard" };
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

function rideProgress(leg: TripLeg, fix: GuideFix) {
  const path = legPath(leg);
  if (!path) return false;
  const located = locateOnPath(path, fix);
  return located.dist <= ON_PATH_M && located.along >= RIDE_START_M;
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
  now: number
): Guidance {
  const leg = plan.legs[state.legIndex];
  const train = leg?.mode === "train";
  const vehicle = train ? "tren" : "micro";

  if (state.phase === "arrived") {
    return { title: "Llegaste a tu destino", detail: destination.label, tone: "ok" };
  }
  if (!fix) {
    return { title: "Buscando tu ubicación…", detail: "Activa el GPS para seguir el viaje", tone: "info" };
  }

  if (state.phase === "toBoard") {
    const meters = Math.round(metersBetween(fix, leg.board));
    const transfer = state.legIndex > 0;
    let detail = `${meters} m · ${minutes(meters)} min a pie`;
    let tone: Guidance["tone"] = "info";
    const ahead = !transfer && times?.waitSeconds != null;
    if (ahead) {
      const left = times.waitSeconds! - (now - times.computedAt) / 1000;
      const slack = left - walkSeconds(meters) - (train ? 45 : 0);
      if (slack < -30) {
        detail += ` · no alcanzas, toma ${train ? "el siguiente" : "la siguiente"}`;
        tone = "alert";
      } else if (slack < 20) {
        detail += " · apura el paso";
        tone = "alert";
      } else if (slack < 120) {
        detail += " · justo a tiempo";
        tone = "warn";
      } else {
        detail += ` · ${vehicle} ${waitText(left)}`;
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
    const stops = orderedStopsOfService(leg.serviceId).slice(
      leg.boardIndex,
      leg.boardIndex + leg.stopCount + 1
    );
    const me: LiveBus = {
      plate: "yo",
      lat: fix.lat,
      lng: fix.lng,
      bearing: 0,
      seenAt: new Date(now).toISOString(),
      direction: leg.serviceId.endsWith("-R") ? "R" : "I",
    };
    const progress =
      stops.length > 0
        ? progressAtStops(
            leg.serviceId,
            stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
            me,
            now
          )
        : null;
    const next = nextStopOf(progress ?? undefined);
    const nextName = next ? stops.find((stop) => stop.id === next.stopId)?.name : null;
    const remaining = progress ? progress.filter((item) => item.state !== "passed").length : null;
    const meters = Math.round(metersBetween(fix, leg.alight));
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

  const meters = Math.round(metersBetween(fix, destination));
  return {
    title: "Camina a tu destino",
    detail: `${meters} m · ${minutes(meters)} min a pie`,
    tone: "info",
  };
}

export type GuideStep = { key: string; label: string; status: "done" | "current" | "pending" };

/** The itinerary as a checklist, with the traveller's progress marked. */
export function guideSteps(state: GuideState, plan: TripPlan, destination: TripPlace): GuideStep[] {
  const items: { key: string; label: string; order: number }[] = [];
  let order = 0;
  plan.legs.forEach((leg, index) => {
    const walk = index === 0 ? plan.boardWalk : (plan.transferWalk ?? 0);
    if (walk >= 25) {
      items.push({
        key: `walk-${index}`,
        label: index === 0 ? `Camina a ${leg.boardName}` : `Cambio a ${leg.boardName}`,
        order,
      });
    }
    order += 1;
    items.push({
      key: `ride-${index}`,
      label: `${leg.code} hasta ${leg.alightName}`,
      order,
    });
    order += 1;
  });
  if (plan.alightWalk >= 25) {
    items.push({ key: "final", label: `Camina a ${destination.label}`, order });
  }
  order += 1;

  const currentOrder =
    state.phase === "arrived"
      ? order
      : state.phase === "toDest"
        ? order - 1
        : state.legIndex * 2 + (state.phase === "toBoard" ? 0 : 1);

  return items.map((item) => ({
    key: item.key,
    label: item.label,
    status: item.order < currentOrder ? "done" : item.order === currentOrder ? "current" : "pending",
  }));
}
