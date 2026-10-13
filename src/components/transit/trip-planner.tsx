"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, Flag, Loader2, LocateFixed, MapPin, MousePointer2, Navigation, Share2, X } from "lucide-react";
import { placeFromGps } from "@/components/transit/map/helpers";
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
  savedPlacesStore,
  setSavedPlace,
  SLOT_LABEL,
  type SavedSlot,
} from "@/lib/saved";
import { acquireFix } from "@/lib/geolocation";
import { useMediaQuery } from "@/lib/use-media-query";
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
  onStart?: (plan: TripPlan, destination: TripPlace, times: PlanTimes | null) => void;
  onClose?: () => void;
  vehicles?: LiveBus[];
  /** Phone position while the map locate button is on. Ride progress follows it. */
  traveller?: LiveBus | null;
  locatingOrigin?: boolean;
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
  onClose,
  vehicles = [],
  traveller = null,
  locatingOrigin = false,
}: TripPlannerProps) {
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [editingPlaces, setEditingPlaces] = useState(false);
  const wide = useMediaQuery("(min-width: 768px)");

  const plans = useMemo(
    () => (origin && destination ? planTrips(origin, destination) : []),
    [origin, destination]
  );
  const arrivals = useApproachingBuses(plans, traveller);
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
  const framedPlan = useRef("");

  useEffect(() => {
    followNearest.current = true;
    framedPlan.current = "";
  }, [searchKey]);

  useEffect(() => {
    if (!origin || !destination || plannedFor.current === searchKey) return;
    plannedFor.current = searchKey;
    track("trip_planned", { options: plans.length, transfers: plans.some((plan) => plan.legs.length > 1) });
  }, [destination, origin, plans, searchKey]);

  useEffect(() => {
    if (!followNearest.current) return;
    const next = ranked[0] ?? null;
    const frameKey = next ? `${searchKey}:${next.id}` : "";
    // The list passes focusMap when a card is chosen. The automatic first result
    // has to do the same, once per plan, or the route stays where the search left the camera.
    const focusMap = Boolean(frameKey && framedPlan.current !== frameKey);
    if (focusMap) framedPlan.current = frameKey;
    onSelect(next, focusMap);
    if (arrivals.ready) followNearest.current = false;
  }, [arrivals.ready, onSelect, ranked, searchKey]);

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
        onOrigin(placeFromGps(fix));
      })
      .catch(() => setLocationError("No se pudo usar tu ubicación."))
      .finally(() => setLocating(false));
  };

  const waitingForGps = locatingOrigin && !origin;
  const showPlaceFields = editingPlaces || !origin || !destination || pickTarget != null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 px-3 py-1">
        {showPlaceFields ? (
          <div className="space-y-2">
            <PlaceField
              letter="A"
              color="#0f766e"
              label="Desde"
              placeholder="Mi ubicación"
              selected={origin}
              picking={pickTarget === "origin"}
              onPick={() => onPickTarget(pickTarget === "origin" ? null : "origin")}
              onSelect={onOrigin}
            />
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={useMyLocation}
                disabled={locating || locatingOrigin}
                className="inline-flex items-center gap-1.5 py-1.5 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-60 md:py-0"
              >
                <LocateFixed className={cn("size-3.5", (locating || locatingOrigin) && "animate-pulse")} />
                Mi ubicación
              </button>
              {destination && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingPlaces(false);
                    onPickTarget(null);
                  }}
                  className="py-1.5 text-[11px] text-muted-foreground hover:text-foreground md:py-0"
                >
                  Listo
                </button>
              )}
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
              onSelect={(place) => {
                onDestination(place);
                if (place) setEditingPlaces(false);
              }}
            />
          </div>
        ) : (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setEditingPlaces(true)}
              className="min-w-0 flex-1 py-0.5 text-left"
            >
              <span className="block truncate text-[13px] font-medium leading-tight">
                {destination.label}
              </span>
              <span className="hidden truncate text-[11px] text-muted-foreground md:mt-0.5 md:block">
                Desde {origin?.label ?? "tu ubicación"}
              </span>
            </button>
            <div className="flex shrink-0 items-center">
              {origin && (
                <button
                  type="button"
                  onClick={() => void shareTrip()}
                  aria-label="Compartir"
                  className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
                >
                  <Share2 className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setEditingPlaces(false);
                  if (onClose) {
                    onClose();
                    return;
                  }
                  onOrigin(null);
                  onDestination(null);
                  onPickTarget(null);
                  onSelect(null);
                }}
                aria-label="Cerrar búsqueda"
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </button>
            </div>
          </div>
        )}
        {shareNotice && (
          <p className="pt-1 text-[11px] text-muted-foreground">{shareNotice}</p>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {!origin || !destination ? (
          <p className="px-4 py-8 text-center text-[13px] text-muted-foreground">
            {waitingForGps
              ? "Buscando tu ubicación…"
              : !origin && destination
                ? "Indica el origen para ver cómo llegar."
                : "Origen y destino para ver cómo llegar."}
          </p>
        ) : plans.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm leading-relaxed text-muted-foreground">
            No hay una línea directa ni un transbordo a menos de 1,5 km a pie de
            esos puntos.
          </p>
        ) : !showAll && !arrivals.ready ? (
          <p className="px-4 py-6 text-center text-[13px] text-muted-foreground">
            Buscando micros en servicio…
          </p>
        ) : ranked.length === 0 ? (
          <div className="px-4 py-6 text-center text-sm leading-relaxed text-muted-foreground">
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
          wide ? (
            <PlanList
              plans={ranked}
              selectedId={selectedId}
              timings={timings}
              vehicles={vehicles}
              traveller={traveller}
              onSelect={(plan, focusMap) => {
                followNearest.current = false;
                onSelect(plan, focusMap);
              }}
            />
          ) : (
            <PlanCarousel
              plans={ranked}
              selectedId={selectedId}
              timings={timings}
              vehicles={vehicles}
              traveller={traveller}
              onSelect={(plan, focusMap) => {
                followNearest.current = false;
                onSelect(plan, focusMap);
              }}
            />
          )
        )}
        {origin && destination && !showAll && arrivals.ready && hiddenCount > 0 && ranked.length > 0 && (
          <p className="hidden px-4 pb-1 text-center text-[11px] text-muted-foreground/70 md:block">
            {hiddenCount === 1
              ? "1 opción oculta: sin micros que alcances, o fuera de horario"
              : `${hiddenCount} opciones ocultas: sin micros que alcances, o fuera de horario`}
          </p>
        )}
      </div>
      {onStart && destination && ranked.some((plan) => plan.id === selectedId) && (
        <div className="shrink-0 px-3 py-1">
          <button
            type="button"
            onClick={() => {
              const chosen = ranked.find((plan) => plan.id === selectedId);
              if (!chosen) return;
              track("trip_started");
              onStart(chosen, destination, timings[chosen.id] ?? null);
            }}
            className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-full bg-foreground text-[13px] font-medium text-background transition-opacity hover:opacity-90"
          >
            <Navigation className="size-4" />
            Comenzar viaje
          </button>
        </div>
      )}
    </div>
  );
}

function planBus(plan: TripPlan, vehicles: LiveBus[]) {
  return plan.boarded
    ? (vehicles.find((item) => item.plate === plan.boarded?.plate) ?? null)
    : null;
}

function PlanList({
  plans,
  selectedId,
  timings,
  vehicles,
  traveller = null,
  onSelect,
}: {
  plans: TripPlan[];
  selectedId: string | null;
  timings: Record<string, PlanTimes>;
  vehicles: LiveBus[];
  traveller?: LiveBus | null;
  onSelect: (plan: TripPlan, focusMap?: boolean) => void;
}) {
  return (
    <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-1">
      {plans.map((plan) => {
        const selected = selectedId === plan.id;
        return (
          <li key={plan.id}>
            <button
              type="button"
              onClick={() => onSelect(plan, true)}
              className={cn(
                "w-full rounded-xl px-3 py-2.5 text-left transition-colors",
                selected ? "bg-muted/50" : "hover:bg-muted/30"
              )}
            >
              <PlanSummary
                plan={plan}
                arrival={timings[plan.id]}
                expanded={selected}
              bus={(plan.boarded ? traveller : null) ?? planBus(plan, vehicles)}
            />
          </button>
        </li>
        );
      })}
    </ul>
  );
}

function PlanCarousel({
  plans,
  selectedId,
  timings,
  vehicles,
  traveller = null,
  onSelect,
}: {
  plans: TripPlan[];
  selectedId: string | null;
  timings: Record<string, PlanTimes>;
  vehicles: LiveBus[];
  traveller?: LiveBus | null;
  onSelect: (plan: TripPlan, focusMap?: boolean) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const plansRef = useLatest(plans);
  const selectedRef = useLatest(selectedId);
  const onSelectRef = useLatest(onSelect);
  const skip = useRef(false);
  const index = Math.max(0, plans.findIndex((plan) => plan.id === selectedId));

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el || !selectedId) return;
    const card = el.children[index] as HTMLElement | undefined;
    if (!card) return;
    skip.current = true;
    const left = card.offsetLeft - (el.clientWidth - card.offsetWidth) / 2;
    el.scrollTo({ left: Math.max(0, left), behavior: "auto" });
    const timer = window.setTimeout(() => {
      skip.current = false;
    }, 120);
    return () => window.clearTimeout(timer);
  }, [index, selectedId]);

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    let timer = 0;
    const onScroll = () => {
      if (skip.current) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const mid = el.scrollLeft + el.clientWidth / 2;
        let best = 0;
        let bestDist = Infinity;
        for (let i = 0; i < el.children.length; i += 1) {
          const card = el.children[i] as HTMLElement;
          const dist = Math.abs(card.offsetLeft + card.offsetWidth / 2 - mid);
          if (dist < bestDist) {
            bestDist = dist;
            best = i;
          }
        }
        const plan = plansRef.current[best];
        if (plan && plan.id !== selectedRef.current) onSelectRef.current(plan, true);
      }, 60);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      el.removeEventListener("scroll", onScroll);
      window.clearTimeout(timer);
    };
  }, [onSelectRef, plansRef, selectedRef]);

  return (
    <div
      ref={scrollerRef}
        className="flex min-h-0 w-full min-w-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {plans.map((plan) => (
        <article
          key={plan.id}
          className="flex min-w-full shrink-0 basis-full snap-start flex-col justify-center px-3 py-1"
        >
          <div className="rounded-xl bg-muted/40 px-3 py-2.5">
            <PlanSummary
              plan={plan}
              arrival={timings[plan.id]}
              expanded
              bus={(plan.boarded ? traveller : null) ?? planBus(plan, vehicles)}
            />
          </div>
        </article>
      ))}
    </div>
  );
}

function PlanSummary({
  plan,
  arrival,
  bus = null,
  expanded = false,
}: {
  plan: TripPlan;
  arrival?: PlanTimes;
  bus?: LiveBus | null;
  expanded?: boolean;
}) {
  const [first, second] = plan.legs;
  const alight = second ?? first;
  const now = useNow(plan.boarded && bus ? 5_000 : 60_000);
  const rideProfiles = useSpeedProfiles(plan.boarded ? [first.serviceId] : []);
  const live = plan.boarded
    ? liveRideProgress(plan, bus, now, rideProfiles[first.serviceId])
    : null;
  const notice = planNotice(plan, arrival);
  const walkMin =
    !expanded && plan.walkMeters >= 25
      ? `${Math.max(1, Math.round(walkSeconds(plan.walkMeters) / 60))} min a pie`
      : null;
  const details = [
    arrival ? `Llegas ${formatClock(arrival.destSeconds, arrival.computedAt)}` : null,
    live?.atAlight ? "bajas ya" : null,
    walkMin,
  ];
  const company = (leg: typeof first) =>
    leg.mode === "train" ? "Biotren" : operatorForLine(leg.code);

  return (
    <span className="block">
      <span className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <LineBadge code={first.code} color={first.color} />
          <span className="truncate text-[11px] text-muted-foreground">
            {company(first)}
          </span>
          {second && (
            <>
              <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" />
              <LineBadge code={second.code} color={second.color} />
              {company(second) !== company(first) && (
                <span className="truncate text-[11px] text-muted-foreground">
                  {company(second)}
                </span>
              )}
            </>
          )}
        </span>
        {notice && (
          <span className={cn("shrink-0 text-[12px] font-medium", notice.className)}>
            {notice.text}
          </span>
        )}
      </span>
      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
        {details.filter(Boolean).join(" · ")}
      </span>
      {expanded && (
        <span className="mt-1.5 block">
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
                  : `${first.alightName} → ${second.boardName}`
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
      )}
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
      <span className={cn("flex min-w-0 flex-1 items-baseline gap-2 text-[12px] leading-snug", !last && "pb-1.5")}>
        <span className="w-12 shrink-0 text-[10px] text-muted-foreground">{label}</span>
        <span className="min-w-0 flex-1 truncate text-foreground/90">{name}</span>
        {walk >= 25 && (
          <span className="shrink-0 text-[10px] text-muted-foreground/70">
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

function useApproachingBuses(plans: TripPlan[], traveller: LiveBus | null) {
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
  const travellerRef = useLatest(traveller);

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
        const phone = travellerRef.current
          ? liveRideProgress(plan, travellerRef.current, now, speeds[first.serviceId])
          : null;
        const vehicle =
          !phone && plan.boarded && first.mode !== "train"
            ? (fleet.find((item) => item.plate === plan.boarded?.plate) ?? null)
            : null;
        const live =
          phone ??
          (vehicle ? liveRideProgress(plan, vehicle, now, speeds[first.serviceId]) : null);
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
  }, [key, plansRef, travellerRef]);

  return { byPlan, ready };
}

/** Asks for a destination from the lines view. Origin defaults to the current GPS point. */
export function DestinationAsk({
  picking,
  suggestionsAbove = false,
  onPick,
  onSelect,
  onFocus,
}: {
  picking: boolean;
  suggestionsAbove?: boolean;
  onPick: () => void;
  onSelect: (place: TripPlace) => void;
  onFocus?: () => void;
}) {
  return (
    <PlaceField
      appearance="ask"
      letter="B"
      color="#9f1239"
      label="¿Dónde quieres ir?"
      placeholder="¿Dónde quieres ir?"
      selected={null}
      picking={picking}
      suggestionsAbove={suggestionsAbove}
      onPick={onPick}
      onSelect={(place) => {
        if (place) onSelect(place);
      }}
      onFocus={onFocus}
    />
  );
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
  appearance = "field",
  onFocus,
  suggestionsAbove = false,
}: {
  letter: "A" | "B";
  color: string;
  label: string;
  placeholder: string;
  selected: TripPlace | null;
  picking: boolean;
  onPick: () => void;
  onSelect: (place: TripPlace | null) => void;
  /** Invitation to choose a destination, without the origin and destination form. */
  appearance?: "field" | "ask";
  onFocus?: () => void;
  /** Draw the suggestion list above the field, for a bar that sits near the bottom. */
  suggestionsAbove?: boolean;
}) {
  const [query, setQuery] = useState(selected?.label ?? "");
  const [open, setOpen] = useState(false);
  const [fetchedAddresses, setAddresses] = useState<TripPlace[]>(NO_PLACES);
  const [loading, setLoading] = useState(false);
  const saved = savedPlacesStore.use();
  const [awaitingAddress, setAwaitingAddress] = useState(false);
  const [lastSelected, setLastSelected] = useState(selected);
  const [reporting, setReporting] = useState(false);
  const askRef = useRef<HTMLDivElement>(null);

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
  const visible = typed ? suggestions.slice(0, 10) : quickPlaces;
  const showList = open && (typed || quickPlaces.length > 0);

  const pick = (place: TripPlace) => {
    if (place.kind === "address" && (!place.lat || !place.lng)) {
      if (geocoded) {
        setQuery(geocoded.label);
        setOpen(false);
        onSelect(geocoded);
        return;
      }
      if (searching) setAwaitingAddress(true);
      return;
    }
    setAwaitingAddress(false);
    setQuery(place.label);
    setOpen(false);
    onSelect(place);
  };

  useEffect(() => {
    if (!awaitingAddress || !geocoded) return;
    onSelect(geocoded);
  }, [awaitingAddress, geocoded, onSelect]);

  const ask = appearance === "ask";

  useEffect(() => {
    const field = askRef.current;
    if (!field) return;
    field.setAttribute("autocomplete", "off");
    field.setAttribute("autocorrect", "off");
    field.setAttribute("autocapitalize", "off");
    field.setAttribute("spellcheck", "false");
    const next = query.replace(/\n/g, "");
    if ((field.textContent ?? "") === next) return;
    field.textContent = next;
  }, [query]);

  return (
    <div className={cn("group space-y-1", suggestionsAbove && "flex flex-col-reverse gap-1 space-y-0")}>
      {!ask && (
        <div className="flex items-center gap-1.5 px-0.5 max-md:hidden">
          <span
            className="flex size-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold text-white"
            style={{ backgroundColor: color }}
          >
            {letter}
          </span>
          <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
        </div>
      )}
      <div className={cn("flex items-center gap-1.5", ask && "h-12 gap-1 rounded-full bg-background pr-1.5 pl-4 shadow-md ring-1 ring-black/10 dark:ring-white/15")}>
        {!ask && (
          <span
            aria-hidden="true"
            className="flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white md:hidden"
            style={{ backgroundColor: color }}
          >
            {letter}
          </span>
        )}
        <div className="relative min-w-0 flex-1">
          {ask && query.length === 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 flex items-center text-[15px] text-muted-foreground md:text-[15px]"
            >
              {placeholder.replace(/[a-záéíóúñ]/gi, (char, index) =>
                index > 0 ? `\u200c${char}` : char
              )}
            </span>
          )}
          {ask ? (
            <div
              ref={askRef}
              contentEditable
              suppressContentEditableWarning
              className="trpbb-ask-field h-12 w-full overflow-hidden bg-transparent py-3 pr-2 text-base leading-6 whitespace-nowrap outline-none"
              spellCheck={false}
              data-1p-ignore="true"
              data-lpignore="true"
              data-form-type="other"
              onInput={(event) => {
                const next = (event.currentTarget.textContent ?? "").replace(/\n/g, "");
                setQuery(next);
                setLoading(next.trim().length >= 3);
                setAwaitingAddress(false);
                setOpen(true);
                if (selected) onSelect(null);
              }}
              onFocus={() => {
                setOpen(true);
                onFocus?.();
              }}
              onPaste={(event) => {
                event.preventDefault();
                const text = event.clipboardData.getData("text/plain").replace(/[\r\n]+/g, " ");
                document.execCommand("insertText", false, text);
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                if (visible.length === 0) return;
                pick(visible[0]);
              }}
            />
          ) : (
            <Input
              type="text"
              value={query}
              placeholder={placeholder}
              aria-label={label}
              className="trpbb-no-autofill h-10 border-border/50 bg-muted/40 px-3 pr-9 text-base shadow-none md:text-sm"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              inputMode="search"
              spellCheck={false}
              enterKeyHint="search"
              data-1p-ignore="true"
              data-lpignore="true"
              data-form-type="other"
              onChange={(event) => {
                setQuery(event.target.value);
                setLoading(event.target.value.trim().length >= 3);
                setAwaitingAddress(false);
                setOpen(true);
                if (selected) onSelect(null);
              }}
              onFocus={() => {
                setOpen(true);
                onFocus?.();
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || visible.length === 0) return;
                event.preventDefault();
                pick(visible[0]);
              }}
            />
          )}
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
          aria-label={ask ? "Elegir el destino en el mapa" : `Marcar ${label.toLowerCase()} en el mapa`}
          title="En el mapa"
          className={cn(
            "inline-flex h-10 min-h-10 shrink-0 touch-manipulation items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors max-md:w-10 max-md:justify-center max-md:px-0",
            ask && "size-9 min-h-9 w-9 rounded-full border-0 bg-transparent px-0",
            picking
              ? "border-foreground bg-foreground text-background"
              : "border-border/50 text-muted-foreground hover:text-foreground",
            ask && picking && "bg-foreground"
          )}
        >
          {ask ? <MapPin className="size-4" /> : <MousePointer2 className="size-3.5" />}
          <span className={ask ? "sr-only" : "max-md:sr-only"}>Mapa</span>
        </button>
      </div>
      {selected && !showList && !ask && (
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
      {selected?.kind === "address" && !showList && !ask && reportsAvailable() && (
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
            "overflow-y-auto overscroll-contain border bg-background",
            ask
              ? "mt-2 w-full rounded-2xl border-border/40 bg-background shadow-lg"
              : "rounded-lg border-border/80",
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
