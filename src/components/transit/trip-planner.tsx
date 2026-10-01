"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, LocateFixed, MapPin, MousePointer2, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  metersUntilBoard,
  planTrips,
  searchStops,
  type TripPlace,
  type TripPlan,
} from "@/lib/plan-trip";
import type { LiveBus } from "@/lib/types";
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
}: TripPlannerProps) {
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);

  const plans = useMemo(
    () => (origin && destination ? planTrips(origin, destination) : []),
    [origin, destination]
  );
  const arrivals = useApproachingBuses(plans);
  const ranked = useMemo(() => {
    return [...plans].sort((left, right) => {
      const leftMeters = arrivals.byPlan[left.id]?.meters;
      const rightMeters = arrivals.byPlan[right.id]?.meters;
      if (leftMeters == null && rightMeters == null) return 0;
      if (leftMeters == null) return 1;
      if (rightMeters == null) return -1;
      return leftMeters - rightMeters;
    });
  }, [arrivals.byPlan, plans]);
  const followNearest = useRef(true);
  const searchKey = `${origin?.id ?? ""}|${destination?.id ?? ""}`;

  useEffect(() => {
    followNearest.current = true;
  }, [searchKey]);

  useEffect(() => {
    if (!followNearest.current) return;
    onSelect(ranked[0] ?? null);
    if (arrivals.ready) followNearest.current = false;
  }, [arrivals.ready, onSelect, ranked]);

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationError("Este navegador no entrega la ubicación.");
      return;
    }
    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        onOrigin({
          id: `geo:${position.coords.latitude.toFixed(5)},${position.coords.longitude.toFixed(5)}`,
          label: "Mi ubicación",
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        });
        setLocating(false);
      },
      () => {
        setLocating(false);
        setLocationError("No se pudo usar tu ubicación.");
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 20000 }
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-3 border-b border-border/70 px-4 py-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight">Planificar</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Elige desde dónde sales y hacia dónde vas.
            </p>
          </div>
          {(origin || destination) && (
            <button
              type="button"
              onClick={() => {
                onOrigin(null);
                onDestination(null);
                onPickTarget(null);
                onSelect(null);
              }}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-md border border-border/80 px-2 text-xs font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground"
            >
              <X className="size-3.5" />
              Limpiar
            </button>
          )}
        </div>
        <PlaceField
          label="Desde"
          placeholder="Paradero, dirección o punto"
          selected={origin}
          picking={pickTarget === "origin"}
          onPick={() => onPickTarget(pickTarget === "origin" ? null : "origin")}
          onSelect={onOrigin}
        />
        <button
          type="button"
          onClick={useMyLocation}
          disabled={locating}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors duration-200 hover:text-foreground disabled:opacity-60"
        >
          <LocateFixed className={cn("size-3.5", locating && "animate-pulse")} />
          Usar mi ubicación como origen
        </button>
        {locationError && (
          <p className="text-xs text-muted-foreground">{locationError}</p>
        )}
        <PlaceField
          label="Hasta"
          placeholder="Paradero, dirección o punto"
          selected={destination}
          picking={pickTarget === "destination"}
          onPick={() => onPickTarget(pickTarget === "destination" ? null : "destination")}
          onSelect={onDestination}
        />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {!origin || !destination ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            Completa origen y destino para ver recorridos.
          </p>
        ) : plans.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm leading-relaxed text-muted-foreground">
            No hay una línea directa ni un transbordo a menos de 500 m de esos
            puntos.
          </p>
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
                    "w-full rounded-lg border px-3 py-3 text-left transition-colors duration-200",
                    selectedId === plan.id
                      ? "border-border bg-muted/70"
                      : "border-transparent hover:border-border/80 hover:bg-muted/50"
                  )}
                >
                  <PlanSummary plan={plan} arrival={arrivals.byPlan[plan.id]} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function PlanSummary({
  plan,
  arrival,
}: {
  plan: TripPlan;
  arrival?: { plate: string; meters: number };
}) {
  const [first, second] = plan.legs;
  return (
    <span className="block">
      <span className="flex items-center gap-1.5 text-sm font-medium">
        <span
          className="rounded-md px-1.5 py-0.5 text-[11px] text-white"
          style={{ backgroundColor: first.color }}
        >
          {first.code}
        </span>
        {second && (
          <>
            <ArrowRight className="size-3.5 text-muted-foreground" />
            <span
              className="rounded-md px-1.5 py-0.5 text-[11px] text-white"
              style={{ backgroundColor: second.color }}
            >
              {second.code}
            </span>
          </>
        )}
        <span className="truncate text-muted-foreground">
          {operatorForLine(first.code)}
          {second ? ` + ${operatorForLine(second.code)}` : ""} · hacia{" "}
          {second ? second.headsign : first.headsign}
        </span>
      </span>
      <span className="mt-1.5 block text-xs leading-relaxed text-muted-foreground">
        Sube en {first.boardName}.{" "}
        {second
          ? `Transbordo en ${first.alightName}. Baja en ${second.alightName}.`
          : `Baja en ${first.alightName}.`}
      </span>
      <span className="mt-1 block text-[11px] text-muted-foreground">
        {plan.legs.reduce((total, leg) => total + leg.stopCount, 0)} paradas
        {plan.walkMeters > 0 ? ` · ${plan.walkMeters} m a pie` : ""}
        {arrival ? ` · ${arrival.plate} a ${formatApproach(arrival.meters)} de pasar` : ""}
      </span>
    </span>
  );
}

const REFRESH_MS = 15_000;

function formatApproach(meters: number) {
  if (meters < 80) return "menos de 80 m";
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

function useApproachingBuses(plans: TripPlan[]) {
  const [byPlan, setByPlan] = useState<Record<string, { plate: string; meters: number }>>({});
  const [ready, setReady] = useState(false);
  const key = plans
    .map((plan) => `${plan.id}:${plan.legs[0]?.serviceId}:${plan.legs[0]?.boardIndex}`)
    .join("|");
  const plansRef = useRef(plans);
  plansRef.current = plans;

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
      const leg = plan.legs[0];
      if (!leg || services.has(leg.serviceId)) continue;
      services.set(leg.serviceId, {
        code: leg.code,
        direction: leg.serviceId.endsWith("-R") ? "R" : "I",
      });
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

      await Promise.all(Array.from({ length: Math.min(4, targets.length) }, () => worker()));
      if (cancelled) return;

      const next: Record<string, { plate: string; meters: number }> = {};
      for (const plan of current) {
        const leg = plan.legs[0];
        if (!leg) continue;
        let best: { plate: string; meters: number } | null = null;
        for (const bus of buses.get(leg.serviceId) ?? []) {
          const remaining = metersUntilBoard(leg.serviceId, leg.boardIndex, bus);
          if (remaining == null) continue;
          if (!best || remaining < best.meters) best = { plate: bus.plate, meters: remaining };
        }
        if (best) next[plan.id] = best;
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
  }, [key]);

  return { byPlan, ready };
}

function PlaceField({
  label,
  placeholder,
  selected,
  picking,
  onPick,
  onSelect,
}: {
  label: string;
  placeholder: string;
  selected: TripPlace | null;
  picking: boolean;
  onPick: () => void;
  onSelect: (place: TripPlace | null) => void;
}) {
  const [query, setQuery] = useState(selected?.label ?? "");
  const [open, setOpen] = useState(false);
  const [addresses, setAddresses] = useState<TripPlace[]>([]);

  useEffect(() => {
    setQuery(selected?.label ?? "");
    if (!selected) setOpen(false);
  }, [selected]);

  useEffect(() => {
    if (selected && query === selected.label) return;
    const trimmed = query.trim();
    if (trimmed.length < 3) {
      setAddresses([]);
      return;
    }

    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/geocode?q=${encodeURIComponent(trimmed)}`);
        if (!response.ok) return;
        const data = (await response.json()) as { places: TripPlace[] };
        setAddresses(data.places ?? []);
      } catch {
        setAddresses([]);
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [query, selected]);

  const stops = searchStops(query, 5);
  const streets = addresses
    .filter((place) => !stops.some((stop) => stop.label === place.label))
    .slice(0, 6);
  const suggestions = [...stops, ...streets];

  return (
    <div className="space-y-1.5">
      <label className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
        <MapPin className="size-3.5" />
        {label}
      </label>
      <div className="flex gap-2">
        <Input
          value={query}
          placeholder={placeholder}
          className="h-10"
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            if (selected) onSelect(null);
          }}
          onFocus={() => setOpen(true)}
        />
        <button
          type="button"
          onClick={onPick}
          aria-pressed={picking}
          className={cn(
            "inline-flex h-10 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors duration-200",
            picking
              ? "border-foreground bg-foreground text-background"
              : "border-border/80 text-muted-foreground hover:text-foreground"
          )}
        >
          <MousePointer2 className="size-3.5" />
          En el mapa
        </button>
      </div>
      {picking && (
        <p className="text-xs text-muted-foreground">
          Toca un punto, una dirección buscada o un paradero del mapa.
        </p>
      )}
      {open && query.trim().length >= 2 && (
        <ul className="max-h-72 overflow-y-auto rounded-lg border border-border/80 bg-background">
          {suggestions.length === 0 ? (
            <li className="px-3 py-2 text-xs text-muted-foreground">Sin coincidencias</li>
          ) : (
            suggestions.map((place) => (
              <li key={place.id}>
                <button
                  type="button"
                  className="w-full truncate px-3 py-2 text-left text-sm transition-colors duration-200 hover:bg-muted"
                  onClick={() => {
                    setQuery(place.label);
                    setOpen(false);
                    onSelect(place);
                  }}
                >
                  {place.label}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
