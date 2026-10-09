"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, ChevronRight, Flag, Loader2, LocateFixed, MousePointer2, Navigation, Share2 } from "lucide-react";
import { ReportForm, reportsAvailable } from "@/components/transit/report-form";
import { Input } from "@/components/ui/input";
import {
  estimatePlanTimes,
  metersUntilBoard,
  planTrips,
  searchStops,
  walkSeconds,
  type PlanTimes,
  type TripPlace,
  type TripPlan,
} from "@/lib/plan-trip";
import { formatParsedAddress, parseChileanAddress } from "@/lib/geocode-address";
import { liveRideProgress } from "@/lib/stop-eta";
import type { LiveBus } from "@/lib/types";
import { useNow } from "@/lib/use-now";
import {
  recentPlacesStore,
  rememberPlace,
  savedPlacesStore,
  setSavedPlace,
  SLOT_LABEL,
  type SavedSlot,
} from "@/lib/saved";
import { acquireFix } from "@/lib/geolocation";
import { track } from "@/lib/track";
import { loadSpeedProfiles, useSpeedProfiles } from "@/lib/use-speed-profiles";
import { describeStatus, serviceStatusOf, type ServiceStatus } from "@/lib/service-hours";
import { useLatest } from "@/lib/use-latest";
import { operatorForLine } from "@/lib/operators";
import { cn } from "@/lib/utils";

type PickTarget = "origin" | "destination";

type TripPlannerProps = {
  selectedId: string | null;
  origin: TripPlace | null;
  destination: TripPlace | null;
  pickTarget: PickTarget | null;
  onOrigin: (place: TripPlace | null) => void;
  onDestination: (place: TripPlace | null) => void;
  onPickTarget: (target: PickTarget | null) => void;
  onSelect: (plan: TripPlan | null, focusMap?: boolean) => void;
  /** Live times of the selected plan, so a collapsed panel can keep showing them. */
  onTimes?: (times: PlanTimes | null) => void;
  onStart?: (plan: TripPlan, destination: TripPlace) => void;
  vehicles?: LiveBus[];
};

export function TripPlanner({
  selectedId,
  origin,
  destination,
  pickTarget,
  onOrigin,
  onDestination,
  onPickTarget,
  onSelect,
  onTimes,
  onStart,
  vehicles = [],
}: TripPlannerProps) {
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  const plans = useMemo(
    () => (origin && destination ? planTrips(origin, destination) : []),
    [origin, destination]
  );
  const arrivals = useApproachingBuses(plans);
  const timings = useMemo(() => {
    const next: Record<string, PlanTimes> = {};
    for (const plan of plans) {
      next[plan.id] = arrivals.byPlan[plan.id] ?? estimatePlanTimes(plan, null);
    }
    return next;
  }, [arrivals.byPlan, plans]);
  const selectedTimes = selectedId ? (timings[selectedId] ?? null) : null;
  const onTimesRef = useLatest(onTimes);
  useEffect(() => {
    onTimesRef.current?.(selectedTimes);
  }, [selectedTimes, onTimesRef]);
  const searchKey = `${origin?.id ?? ""}|${destination?.id ?? ""}`;
  const [showAllFor, setShowAllFor] = useState<string | null>(null);
  const showAll = showAllFor === searchKey;
  const operating = useMemo(
    () =>
      plans.filter((plan) => timings[plan.id]?.reporting),
    [plans, timings]
  );
  // Until the live feed answers nobody is "reporting" yet, so keep the list for later.
  const ranked = useMemo(() => {
    const boarded = plans.filter((plan) => plan.boarded);
    const listed = showAll
      ? plans
      : arrivals.ready
        ? [...boarded.filter((plan) => !operating.some((item) => item.id === plan.id)), ...operating]
        : boarded;
    return [...listed].sort((left, right) => {
      if (Boolean(left.boarded) !== Boolean(right.boarded)) return left.boarded ? -1 : 1;
      const leftClosed = planServiceStatus(left, timings[left.id]).state === "closed";
      const rightClosed = planServiceStatus(right, timings[right.id]).state === "closed";
      if (leftClosed !== rightClosed) return leftClosed ? 1 : -1;
      const leftTime = timings[left.id]?.destSeconds;
      const rightTime = timings[right.id]?.destSeconds;
      if (leftTime == null && rightTime == null) return 0;
      if (leftTime == null) return 1;
      if (rightTime == null) return -1;
      return leftTime - rightTime;
    });
  }, [arrivals.ready, operating, plans, showAll, timings]);
  const hiddenCount = plans.length - operating.length;
  const plannedFor = useRef("");
  const followNearest = useRef(true);

  useEffect(() => {
    followNearest.current = true;
  }, [searchKey]);

  useEffect(() => {
    if (!origin || !destination || plannedFor.current === searchKey) return;
    plannedFor.current = searchKey;
    track("trip_planned", { options: plans.length, transfers: plans.some((plan) => plan.legs.length > 1) });
  }, [destination, origin, plans, searchKey]);

  useEffect(() => {
    if (!followNearest.current) return;
    onSelect(ranked[0] ?? null);
    if (arrivals.ready) followNearest.current = false;
  }, [arrivals.ready, onSelect, ranked]);

  const shareTrip = async () => {
    track("trip_shared");
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Viaje en micro · TRPBB", url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareNotice("Enlace copiado");
    } catch {
      setShareNotice("No se pudo compartir");
    }
    window.setTimeout(() => setShareNotice(null), 2500);
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationError("Este navegador no entrega la ubicación.");
      return;
    }
    setLocating(true);
    setLocationError(null);
    acquireFix()
      .then((fix) => {
        onOrigin({
          id: `geo:${fix.lat.toFixed(5)},${fix.lng.toFixed(5)}`,
          label: "Mi ubicación",
          lat: fix.lat,
          lng: fix.lng,
        });
      })
      .catch(() => setLocationError("No se pudo usar tu ubicación."))
      .finally(() => setLocating(false));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-2 border-b border-border/40 px-3 py-2">
        <PlaceField
          letter="A"
          color="#0f766e"
          label="Desde"
          placeholder="Ej. Las Heras 1750"
          selected={origin}
          picking={pickTarget === "origin"}
          onPick={() => onPickTarget(pickTarget === "origin" ? null : "origin")}
          onSelect={onOrigin}
        />
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={useMyLocation}
            disabled={locating}
            className="inline-flex items-center gap-1.5 py-1.5 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-60 md:py-0"
          >
            <LocateFixed className={cn("size-3.5", locating && "animate-pulse")} />
            Mi ubicación
          </button>
          <div className="flex items-center gap-3">
            {origin && destination && (
              <button
                type="button"
                onClick={() => void shareTrip()}
                className="inline-flex items-center gap-1 py-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground md:py-0"
              >
                <Share2 className="size-3" />
                {shareNotice ?? "Compartir"}
              </button>
            )}
            {(origin || destination) && (
              <button
                type="button"
                onClick={() => {
                  const from = origin;
                  const to = destination;
                  onOrigin(to);
                  onDestination(from);
                  onPickTarget(null);
                }}
                className="inline-flex items-center gap-1 py-1.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground md:py-0"
              >
                <ArrowUpDown className="size-3" />
                Invertir
              </button>
            )}
            {(origin || destination) && (
              <button
                type="button"
                onClick={() => {
                  onOrigin(null);
                  onDestination(null);
                  onPickTarget(null);
                  onSelect(null);
                }}
                className="py-1.5 text-[11px] text-muted-foreground/70 transition-colors hover:text-muted-foreground md:py-0"
              >
                Limpiar
              </button>
            )}
          </div>
        </div>
        {locationError && (
          <p className="text-[11px] text-muted-foreground">{locationError}</p>
        )}
        <PlaceField
          letter="B"
          color="#9f1239"
          label="Hasta"
          placeholder="Ej. Collao 1234"
          selected={destination}
          picking={pickTarget === "destination"}
          onPick={() => onPickTarget(pickTarget === "destination" ? null : "destination")}
          onSelect={onDestination}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {!origin || !destination ? (
          <p className="px-2 py-8 text-center text-[13px] text-muted-foreground">
            Origen y destino para ver cómo llegar.
          </p>
        ) : plans.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm leading-relaxed text-muted-foreground">
            No hay una línea directa ni un transbordo a menos de 1,5 km a pie de
            esos puntos.
          </p>
        ) : !showAll && !arrivals.ready ? (
          <p className="px-2 py-6 text-center text-[13px] text-muted-foreground">
            Buscando micros en servicio…
          </p>
        ) : ranked.length === 0 ? (
          <div className="px-2 py-6 text-center text-sm leading-relaxed text-muted-foreground">
            <p>
              Ninguna línea de este viaje tiene micros que alcances a tomar ahora, o están
              fuera de horario.
            </p>
            <button
              type="button"
              onClick={() => {
                followNearest.current = true;
                setShowAllFor(searchKey);
              }}
              className="mt-2 text-[12px] underline underline-offset-2 hover:text-foreground"
            >
              Ver las {plans.length} opciones sin datos en vivo
            </button>
          </div>
        ) : (
          <ul className="flex flex-col gap-1">
            {ranked.map((plan) => (
              <li key={plan.id}>
                <button
                  type="button"
                  onClick={() => {
                    followNearest.current = false;
                    onSelect(plan, true);
                  }}
                  className={cn(
                    "w-full rounded-lg px-2.5 py-2.5 text-left transition-colors",
                    selectedId === plan.id
                      ? "bg-muted/70"
                      : "hover:bg-muted/40"
                  )}
                >
                  <PlanSummary
                    plan={plan}
                    arrival={timings[plan.id]}
                    bus={
                      plan.boarded
                        ? (vehicles.find((item) => item.plate === plan.boarded?.plate) ?? null)
                        : null
                    }
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
        {origin && destination && !showAll && arrivals.ready && hiddenCount > 0 && ranked.length > 0 && (
          <p className="px-2 pt-2 text-center text-[11px] text-muted-foreground/70">
            {hiddenCount === 1
              ? "1 opción oculta: sin micros que alcances, o fuera de horario"
              : `${hiddenCount} opciones ocultas: sin micros que alcances, o fuera de horario`}
          </p>
        )}
      </div>
      {onStart && destination && ranked.some((plan) => plan.id === selectedId) && (
        <div className="shrink-0 border-t border-border/40 px-3 py-2">
          <button
            type="button"
            onClick={() => {
              const chosen = ranked.find((plan) => plan.id === selectedId);
              if (!chosen) return;
              track("trip_started");
              onStart(chosen, destination);
            }}
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-foreground text-[13px] font-medium text-background transition-opacity hover:opacity-90"
          >
            <Navigation className="size-4" />
            Comenzar viaje
          </button>
        </div>
      )}
    </div>
  );
}

function PlanSummary({
  plan,
  arrival,
  bus = null,
}: {
  plan: TripPlan;
  arrival?: PlanTimes;
  bus?: LiveBus | null;
}) {
  const [first, second] = plan.legs;
  const alight = second ?? first;
  const now = useNow(plan.boarded && bus ? 5_000 : 60_000);
  const rideProfiles = useSpeedProfiles(plan.boarded ? [first.serviceId] : []);
  const live = plan.boarded
    ? liveRideProgress(plan, bus, now, rideProfiles[first.serviceId])
    : null;
  const notice = planNotice(plan, arrival);
  const stops = live
    ? live.atAlight
      ? "bajas en la próxima"
      : `${live.stopCount} paradas`
    : `${plan.legs.reduce((total, leg) => total + leg.stopCount, 0)} paradas`;
  const details = [
    arrival ? `llegas ${formatClock(arrival.destSeconds, arrival.computedAt)}` : null,
    arrival?.waitSeconds != null && !plan.boarded ? `próxima en ${formatWait(arrival.waitSeconds)}` : null,
    stops,
    plan.walkMeters > 0 ? `${plan.walkMeters} m a pie` : null,
  ].filter(Boolean);

  return (
    <span className="block">
      <span className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5">
          <LineBadge code={first.code} color={first.color} />
          {second && (
            <>
              <ChevronRight className="size-3 text-muted-foreground/60" />
              <LineBadge code={second.code} color={second.color} />
            </>
          )}
        </span>
        {notice && (
          <span className={cn("shrink-0 text-[12px] font-medium", notice.className)}>
            {notice.text}
          </span>
        )}
      </span>
      <span className="mt-1 block truncate text-[11px] text-muted-foreground">
        {details.join(" · ")}
      </span>
      <span className="mt-2 block">
        {!(plan.boarded && live?.atAlight) && (
          <PlanStep
            color={first.color}
            label={plan.boarded ? "Sigue" : "Sube"}
            name={live?.nextName ?? first.boardName}
            walk={plan.boarded ? 0 : plan.boardWalk}
            first
          />
        )}
        {second && (
          <PlanStep
            color="#b45309"
            label="Cambio"
            name={
              first.alightName === second.boardName
                ? first.alightName
                : `${first.alightName} → ${second.boardName}`.replace(" → ", "\n→ ")
            }
            walk={plan.transferWalk}
          />
        )}
        <PlanStep
          color={alight.color}
          label="Baja"
          name={alight.alightName}
          walk={plan.alightWalk}
          first={Boolean(plan.boarded && live?.atAlight)}
          last
        />
      </span>
      <span className="mt-1.5 block truncate text-[10px] text-muted-foreground/60">
        {operatorForLine(first.code)}
        {second ? ` · ${operatorForLine(second.code)}` : ""} · hacia {alight.headsign}
      </span>
    </span>
  );
}

function LineBadge({ code, color }: { code: string; color: string }) {
  return (
    <span
      className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-none text-white"
      style={{ backgroundColor: color }}
    >
      {code}
    </span>
  );
}

export function planServiceStatus(plan: TripPlan, arrival?: PlanTimes): ServiceStatus {
  let open: ServiceStatus | null = null;
  for (const leg of plan.legs) {
    const status = serviceStatusOf(leg.serviceId);
    // Buses reporting on the road beat the published timetable (late services, extra runs).
    if (status.state === "closed") {
      if (arrival?.reporting) continue;
      return status;
    }
    if (status.state === "open" && status.closingSoon) open = status;
    else if (!open && status.state === "open") open = status;
  }
  return open ?? { state: "unknown" };
}

export function planNotice(
  plan: TripPlan,
  arrival?: PlanTimes
): { text: string; className: string } | null {
  const status = planServiceStatus(plan, arrival);
  const leave = arrival?.leaveInSeconds;
  const warn = "text-amber-700 dark:text-amber-400";

  if (status.state === "closed") return { text: describeStatus(status) ?? "", className: warn };
  if (plan.boarded) {
    return { text: "A bordo", className: "text-emerald-700 dark:text-emerald-400" };
  }
  const vehicle = plan.legs[0].mode === "train" ? "tren" : "micro";
  if (leave != null) {
    return {
      text: leaveMessage(leave, vehicle),
      className:
        leave < 60 ? "text-rose-700 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400",
    };
  }
  if (status.state === "open" && status.closingSoon) {
    return { text: describeStatus(status) ?? "", className: warn };
  }
  if (arrival && arrival.waitSeconds == null && status.state === "open") {
    return {
      text: vehicle === "tren" ? "Sin más trenes hoy" : "Hora estimada",
      className: "text-muted-foreground font-normal",
    };
  }
  return null;
}

/** Whether the walk to the boarding point still beats the vehicle, given the seconds left to leave. */
export function walkPace(
  plan: TripPlan,
  leaveSeconds: number | null
): { text: string; className: string } | null {
  if (leaveSeconds == null || plan.boardWalk < 25) return null;
  if (leaveSeconds >= 120) {
    return { text: "vas con tiempo", className: "text-emerald-700 dark:text-emerald-400" };
  }
  if (leaveSeconds >= 20) {
    return { text: "justo a tiempo, camina directo", className: "text-amber-700 dark:text-amber-400" };
  }
  if (leaveSeconds >= -30) {
    return { text: "apura el paso", className: "text-rose-700 dark:text-rose-400" };
  }
  return { text: "no alcanzas, toma la siguiente", className: "text-rose-700 dark:text-rose-400" };
}

export function leaveMessage(seconds: number, vehicle: "micro" | "tren" = "micro") {
  if (seconds < -30) {
    return `Si sales ahora no alcanzas ${vehicle === "tren" ? "este tren" : "esta micro"}; tomarías ${vehicle === "tren" ? "el siguiente" : "la siguiente"}`;
  }
  if (seconds < 60) return "Sal ahora";
  return `Sal en ${Math.round(seconds / 60)} min`;
}

function PlanStep({
  color,
  label,
  name,
  walk = 0,
  first = false,
  last = false,
}: {
  color: string;
  label: string;
  name: string;
  walk?: number;
  first?: boolean;
  last?: boolean;
}) {
  return (
    <span className="flex min-w-0 gap-2.5">
      <span className="relative flex w-2 shrink-0 justify-center">
        <span
          className={cn(
            "absolute left-1/2 w-px -translate-x-1/2 bg-border",
            first ? "top-2.5 bottom-0" : last ? "top-0 h-2.5" : "inset-y-0"
          )}
        />
        <span
          className="relative mt-[5px] size-2 rounded-full ring-2 ring-background"
          style={{ backgroundColor: color }}
        />
      </span>
      <span className={cn("flex min-w-0 flex-1 items-start gap-2 text-[12px] leading-snug", !last && "pb-1.5")}>
        <span className="min-w-0 flex-1 break-words">
          <span className="whitespace-pre-line text-foreground/90">{name}</span>
          <span className="ml-1.5 whitespace-nowrap text-[10px] text-muted-foreground">{label}</span>
        </span>
        {walk >= 25 && (
          <span className="shrink-0 whitespace-nowrap pt-px text-[10px] text-muted-foreground/70">
            {Math.max(1, Math.round(walkSeconds(walk) / 60))} min a pie
          </span>
        )}
      </span>
    </span>
  );
}

const REFRESH_MS = 15_000;
const NO_PLACES: TripPlace[] = [];

export function formatWait(seconds: number) {
  const minutes = Math.max(0, Math.round(seconds / 60));
  if (minutes < 1) return "ahora";
  if (minutes === 1) return "1 min";
  return `${minutes} min`;
}

export function formatClock(fromSeconds: number, computedAt: number) {
  const at = new Date(computedAt + fromSeconds * 1000);
  return at.toLocaleTimeString("es-CL", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function approachingBuses(buses: LiveBus[], serviceId: string, boardIndex: number) {
  const approaching: { plate: string; meters: number; seenAt: string }[] = [];
  for (const bus of buses) {
    const remaining = metersUntilBoard(serviceId, boardIndex, bus);
    if (remaining == null) continue;
    approaching.push({ plate: bus.plate, meters: remaining, seenAt: bus.seenAt });
  }
  return approaching;
}

function useApproachingBuses(plans: TripPlan[]) {
  const [byPlan, setByPlan] = useState<Record<string, PlanTimes>>({});
  const [ready, setReady] = useState(false);
  const key = plans
    .map((plan) =>
      plan.legs
        .map((leg) => `${plan.id}:${leg.serviceId}:${leg.boardIndex}`)
        .join(",")
    )
    .join("|");
  const plansRef = useLatest(plans);

  useEffect(() => {
    const current = plansRef.current;
    if (current.length === 0) {
      setByPlan({});
      setReady(false);
      return;
    }

    let cancelled = false;
    setReady(false);
    const services = new Map<string, { code: string; direction: "I" | "R" }>();
    for (const plan of current) {
      for (const leg of plan.legs) {
        if (leg.mode === "train" || services.has(leg.serviceId)) continue;
        services.set(leg.serviceId, {
          code: leg.code,
          direction: leg.serviceId.endsWith("-R") ? "R" : "I",
        });
      }
    }
    const targets = [...services.entries()];

    const load = async () => {
      const buses = new Map<string, LiveBus[]>();
      let cursor = 0;
      const worker = async () => {
        while (cursor < targets.length) {
          const index = cursor;
          cursor += 1;
          const [serviceId, target] = targets[index];
          try {
            const response = await fetch(
              `/api/live?route=${encodeURIComponent(target.code)}&direction=${target.direction}`
            );
            if (!response.ok) continue;
            const payload = (await response.json()) as { buses?: LiveBus[] };
            buses.set(serviceId, payload.buses ?? []);
          } catch {
            buses.set(serviceId, []);
          }
        }
      };

      const [speeds] = await Promise.all([
        loadSpeedProfiles(targets.map(([serviceId]) => serviceId)),
        Promise.all(Array.from({ length: Math.min(4, targets.length) }, () => worker())),
      ]);
      if (cancelled) return;

      const next: Record<string, PlanTimes> = {};
      const now = Date.now();
      for (const plan of current) {
        const first = plan.legs[0];
        const second = plan.legs[1];
        if (!first) continue;
        const fleet = buses.get(first.serviceId) ?? [];
        const vehicle =
          plan.boarded && first.mode !== "train"
            ? (fleet.find((item) => item.plate === plan.boarded?.plate) ?? null)
            : null;
        const live = vehicle
          ? liveRideProgress(plan, vehicle, now, speeds[first.serviceId])
          : null;
        const timed =
          plan.boarded && live
            ? {
                ...plan,
                boarded: {
                  ...plan.boarded,
                  approachMeters: live.remainingMeters,
                  remainingMeters: live.remainingMeters,
                },
              }
            : plan;
        next[plan.id] = estimatePlanTimes(
          timed,
          approachingBuses(fleet, first.serviceId, first.boardIndex),
          second
            ? approachingBuses(buses.get(second.serviceId) ?? [], second.serviceId, second.boardIndex)
            : null,
          now,
          speeds
        );
      }
      setByPlan(next);
      setReady(true);
    };

    void load();
    const timer = window.setInterval(() => {
      void load();
    }, REFRESH_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [key, plansRef]);

  return { byPlan, ready };
}

function PlaceField({
  letter,
  color,
  label,
  placeholder,
  selected,
  picking,
  onPick,
  onSelect,
}: {
  letter: "A" | "B";
  color: string;
  label: string;
  placeholder: string;
  selected: TripPlace | null;
  picking: boolean;
  onPick: () => void;
  onSelect: (place: TripPlace | null) => void;
}) {
  const [query, setQuery] = useState(selected?.label ?? "");
  const [open, setOpen] = useState(false);
  const [fetchedAddresses, setAddresses] = useState<TripPlace[]>(NO_PLACES);
  const [loading, setLoading] = useState(false);
  const saved = savedPlacesStore.use();
  const recents = recentPlacesStore.use();
  const [awaitingAddress, setAwaitingAddress] = useState(false);
  const [lastSelected, setLastSelected] = useState(selected);
  const [reporting, setReporting] = useState(false);

  if (selected !== lastSelected) {
    setLastSelected(selected);
    setReporting(false);
    setQuery(selected?.label ?? "");
    setAwaitingAddress(false);
    setOpen(false);
  }

  const tooShort = query.trim().length < 3;
  const settled = Boolean(selected && query === selected.label);

  useEffect(() => {
    if (settled || tooShort) return;
    const trimmed = query.trim();

    const controller = new AbortController();
    let retry = 0;

    const load = async (attempt: number) => {
      setLoading(true);
      try {
        const response = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = (await response.json()) as { places: TripPlace[] };
        const places = data.places ?? [];
        setAddresses(places);
        // The server keeps loading street data after answering with a rough guess,
        // so asking again shortly after usually returns the exact spot.
        const rough = places.some((place) => place.hint === "Ubicación aproximada");
        if (rough && attempt < 2) {
          retry = window.setTimeout(() => void load(attempt + 1), 7_000);
        }
      } catch {
        if (controller.signal.aborted) return;
        setAddresses([]);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    const timer = window.setTimeout(() => void load(0), 280);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.clearTimeout(retry);
    };
  }, [query, settled, tooShort]);

  const addresses = tooShort ? NO_PLACES : fetchedAddresses;
  const searching = loading && !tooShort && !settled;
  const parsed = parseChileanAddress(query);
  const typedLabel = formatParsedAddress(parsed);
  const stops = searchStops(query, 3).map((place) => ({
    ...place,
    kind: "stop" as const,
    hint: "Paradero",
  }));
  const geocoded = addresses.find((place) => place.kind === "address") ?? null;
  const typedAddress: TripPlace | null = typedLabel
    ? {
        id: geocoded?.id ?? `typed:${typedLabel}`,
        label: geocoded?.label ?? typedLabel,
        lat: geocoded?.lat ?? 0,
        lng: geocoded?.lng ?? 0,
        kind: "address",
        hint: geocoded
          ? (geocoded.hint ?? "Dirección")
          : searching
            ? "Buscando en el mapa…"
            : "No se encontró en el mapa",
      }
    : null;

  const suggestions: TripPlace[] = [];
  const seenIds = new Set<string>();
  const addSuggestion = (place: TripPlace) => {
    if (seenIds.has(place.id)) return;
    seenIds.add(place.id);
    suggestions.push(place);
  };
  if (typedAddress) addSuggestion(typedAddress);
  for (const stop of stops) addSuggestion(stop);
  for (const place of addresses) {
    if (place.kind === "street") continue;
    if (typedAddress && place.kind === "address") continue;
    addSuggestion(place);
  }
  const typed = query.trim().length >= 2;
  const quickPlaces: TripPlace[] = [];
  for (const slot of ["casa", "trabajo"] as const) {
    const place = saved[slot];
    if (place) quickPlaces.push({ ...place, hint: SLOT_LABEL[slot] });
  }
  for (const place of recents) {
    if (quickPlaces.some((item) => item.id === place.id)) continue;
    quickPlaces.push({ ...place, hint: "Reciente" });
  }
  const visible = typed ? suggestions.slice(0, 10) : quickPlaces;
  const showList = open && (typed || quickPlaces.length > 0);

  const pick = (place: TripPlace) => {
    if (place.kind === "address" && (!place.lat || !place.lng)) {
      if (geocoded) {
        setQuery(geocoded.label);
        setOpen(false);
        rememberPlace(geocoded);
        onSelect(geocoded);
        return;
      }
      if (searching) setAwaitingAddress(true);
      return;
    }
    setAwaitingAddress(false);
    setQuery(place.label);
    setOpen(false);
    rememberPlace(place);
    onSelect(place);
  };

  useEffect(() => {
    if (!awaitingAddress || !geocoded) return;
    rememberPlace(geocoded);
    onSelect(geocoded);
  }, [awaitingAddress, geocoded, onSelect]);

  return (
    <div className="group space-y-1">
      <div className="flex items-center gap-1.5 px-0.5 max-md:hidden">
        <span
          className="flex size-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
          style={{ backgroundColor: color }}
        >
          {letter}
        </span>
        <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      </div>
      <div className="flex items-center gap-1.5">
        <span
          aria-hidden="true"
          className="flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white md:hidden"
          style={{ backgroundColor: color }}
        >
          {letter}
        </span>
        <div className="relative min-w-0 flex-1">
          <Input
            value={query}
            placeholder={placeholder}
            aria-label={label}
            className="h-10 border-border/50 bg-muted/40 px-3 pr-9 text-base shadow-none md:text-sm"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            onChange={(event) => {
              setQuery(event.target.value);
              setLoading(event.target.value.trim().length >= 3);
              setAwaitingAddress(false);
              setOpen(true);
              if (selected) onSelect(null);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || visible.length === 0) return;
              event.preventDefault();
              pick(visible[0]);
            }}
          />
          {searching && (
            <Loader2
              role="status"
              aria-label="Buscando"
              className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground"
            />
          )}
        </div>
        <button
          type="button"
          onClick={onPick}
          aria-pressed={picking}
          aria-label={`Marcar ${label.toLowerCase()} en el mapa`}
          title="En el mapa"
          className={cn(
            "inline-flex h-10 min-h-10 shrink-0 touch-manipulation items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors max-md:w-10 max-md:justify-center max-md:px-0",
            picking
              ? "border-foreground bg-foreground text-background"
              : "border-border/50 text-muted-foreground hover:text-foreground"
          )}
        >
          <MousePointer2 className="size-3.5" />
          <span className="max-md:sr-only">Mapa</span>
        </button>
      </div>
      {selected && !showList && (
        <div className="flex gap-3 px-0.5 max-md:hidden max-md:group-focus-within:flex">
          {(Object.keys(SLOT_LABEL) as SavedSlot[]).map((slot) => {
            const isSaved = saved[slot]?.id === selected.id;
            return (
              <button
                key={slot}
                type="button"
                onClick={() => setSavedPlace(slot, isSaved ? null : selected)}
                aria-pressed={isSaved}
                className="py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground md:py-0"
              >
                {isSaved ? `✓ ${SLOT_LABEL[slot]}` : `Guardar como ${SLOT_LABEL[slot]}`}
              </button>
            );
          })}
        </div>
      )}
      {selected?.kind === "address" && !showList && reportsAvailable() && (
        reporting ? (
          <ReportForm
            kinds={["address_wrong"]}
            context={{ lat: selected.lat, lng: selected.lng, subject: `Dirección: ${selected.label}` }}
            onClose={() => setReporting(false)}
            className="px-0.5 py-1"
          />
        ) : (
          <button
            type="button"
            onClick={() => setReporting(true)}
            className="inline-flex items-center gap-1 px-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground max-md:hidden max-md:group-focus-within:inline-flex"
          >
            <Flag className="size-3" />
            ¿Mal ubicada? Reportar
          </button>
        )
      )}
      {showList && (
        <ul
          className={cn(
            "overflow-y-auto overscroll-contain rounded-lg border border-border/80 bg-background",
            typed ? "max-h-56 md:max-h-72" : "max-h-36"
          )}
        >
          {visible.length === 0 ? (
            <li className="px-3 py-2 text-xs text-muted-foreground">
              {searching ? "Buscando dirección…" : "Sin coincidencias"}
            </li>
          ) : (
            visible.map((place) => (
              <li key={place.id}>
                <button
                  type="button"
                  className={cn(
                    "w-full px-3 text-left transition-colors duration-200 hover:bg-muted",
                    typed ? "py-2" : "flex items-baseline gap-2 py-1.5"
                  )}
                  onClick={() => pick(place)}
                >
                  <span className={cn("truncate text-sm", typed ? "block" : "min-w-0 flex-1")}>
                    {place.label}
                  </span>
                  {place.hint && (
                    <span
                      className={cn(
                        "truncate text-[11px] text-muted-foreground",
                        typed ? "block" : "shrink-0"
                      )}
                    >
                      {place.hint}
                    </span>
                  )}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
