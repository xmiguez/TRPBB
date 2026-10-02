"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import { Bus, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { RouteDetail } from "@/components/transit/route-detail";
import { RouteList } from "@/components/transit/route-list";
import { RouteMap } from "@/components/transit/route-map";
import { RouteSearch } from "@/components/transit/route-search";
import { TripPlanner } from "@/components/transit/trip-planner";
import type { TripPlace, TripPlan } from "@/lib/plan-trip";
import { BUS_LINES, searchLines } from "@/lib/routes";
import { useLiveBuses } from "@/lib/use-live-buses";
import { cn } from "@/lib/utils";

export function TransitShell() {
  const lines = BUS_LINES;
  const [query, setQuery] = useState("");
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    null
  );
  const [panelOpen, setPanelOpen] = useState(true);
  const [mode, setMode] = useState<"lines" | "plan">("lines");
  const [trip, setTrip] = useState<TripPlan | null>(null);
  const [origin, setOrigin] = useState<TripPlace | null>(null);
  const [destination, setDestination] = useState<TripPlace | null>(null);
  const [pickTarget, setPickTarget] = useState<"origin" | "destination" | null>(null);
  const [isPending, startTransition] = useTransition();
  const [cameraNonce, setCameraNonce] = useState(0);
  const handleTripSelect = useCallback((plan: TripPlan | null, focusMap?: boolean) => {
    setTrip(plan);
    if (focusMap) setCameraNonce((nonce) => nonce + 1);
  }, []);

  const filteredLines = useMemo(
    () => searchLines(query, lines),
    [lines, query]
  );

  const selectedLine =
    lines.find((line) => line.id === selectedLineId) ?? null;

  const resolvedVariantId =
    selectedLine &&
    selectedVariantId &&
    selectedLine.variants.some((variant) => variant.id === selectedVariantId)
      ? selectedVariantId
      : (selectedLine?.variants[0]?.id ?? null);

  const selectedVariant =
    selectedLine?.variants.find((variant) => variant.id === resolvedVariantId) ??
    null;

  const tripLive = mode === "plan" ? trip?.legs[0] : null;
  const mapLine =
    tripLive
      ? (lines.find((line) => line.id === tripLive.lineId) ?? selectedLine)
      : selectedLine;
  const mapVariant = tripLive
    ? (mapLine?.variants.find((variant) => variant.id === tripLive.serviceId) ??
      null)
    : selectedVariant;
  const liveDirection = tripLive
    ? tripLive.serviceId.endsWith("-R")
      ? "R"
      : "I"
    : selectedVariant
      ? selectedVariant.id.endsWith("-R")
        ? "R"
        : "I"
      : null;
  const liveRoute = tripLive?.code ?? selectedLine?.code ?? null;
  const live = useLiveBuses(liveRoute, liveRoute ? "both" : null);
  const variantBuses = live.buses.filter((bus) => bus.direction === liveDirection);
  const tripPaths = useMemo(
    () =>
      mode === "plan" && trip
        ? trip.legs.map((leg) => ({ color: leg.color, points: leg.path }))
        : [],
    [mode, trip]
  );
  const tripPins = useMemo(() => {
    if (mode !== "plan") return [];
    const pins = [];
    if (origin) {
      pins.push({ lat: origin.lat, lng: origin.lng, label: "Desde", color: "#0f766e" });
    }
    if (destination) {
      pins.push({
        lat: destination.lat,
        lng: destination.lng,
        label: "Hasta",
        color: "#9f1239",
      });
    }
    if (trip) {
      const last = trip.legs[trip.legs.length - 1];
      pins.push(
        { ...trip.legs[0].board, label: "Sube", color: "#0f766e" },
        { ...last.alight, label: "Baja", color: "#9f1239" }
      );
      if (trip.legs.length > 1) {
        pins.splice(pins.length - 1, 0, {
          ...trip.legs[0].alight,
          label: "Transbordo",
          color: "#b45309",
        });
      }
    }
    return pins;
  }, [destination, mode, origin, trip]);

  const handleSelectLine = (lineId: string, variantId?: string) => {
    if (lineId === selectedLineId && !variantId) {
      startTransition(() => {
        setSelectedLineId(null);
        setSelectedVariantId(null);
      });
      return;
    }
    const line = lines.find((item) => item.id === lineId);
    const variant =
      line?.variants.find((item) => item.id === variantId) ?? line?.variants[0];
    startTransition(() => {
      setMode("lines");
      setSelectedLineId(lineId);
      setSelectedVariantId(variant?.id ?? null);
      setPanelOpen(true);
    });
  };

  const handleQueryChange = (value: string) => {
    setQuery(value);
    if (value.trim()) return;
    startTransition(() => {
      setSelectedLineId(null);
      setSelectedVariantId(null);
    });
  };

  return (
    <div className="relative h-dvh overflow-hidden bg-background text-foreground">
      <section className="absolute inset-0 z-0">
        <RouteMap
          line={mapLine}
          variant={mapVariant}
          buses={live.buses}
          tripPaths={tripPaths}
          tripPins={tripPins}
          isTransitioning={isPending}
          onSelectLine={handleSelectLine}
          onClearLine={
            mode === "plan"
              ? undefined
              : () => {
                  startTransition(() => {
                    setSelectedLineId(null);
                    setSelectedVariantId(null);
                  });
                }
          }
          pickTarget={mode === "plan" ? pickTarget : null}
          onPickPlace={(place) => {
            if (pickTarget === "origin") setOrigin(place);
            if (pickTarget === "destination") setDestination(place);
            setPickTarget(null);
          }}
          onHoldPlace={
            mode === "plan"
              ? (place) => {
                  if (!origin) setOrigin(place);
                  else setDestination(place);
                  setPickTarget(null);
                }
              : undefined
          }
          holdHint={mode !== "plan" ? null : !origin ? "origin" : !destination ? "destination" : null}
          updatedAt={live.updatedAt}
          cameraToken={`${origin?.id ?? ""}|${destination?.id ?? ""}|${selectedLineId ?? ""}|${resolvedVariantId ?? ""}|${cameraNonce}`}
        />
      </section>

      <header className="absolute top-3 left-3 z-30 flex h-14 w-[min(calc(100%-1.5rem),26rem)] items-center justify-between rounded-2xl border border-border/70 bg-background/80 px-3 shadow-lg backdrop-blur-xl md:px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border/80 bg-primary text-primary-foreground">
            <Bus className="size-4" aria-hidden />
          </div>
          <div className="min-w-0 leading-tight">
            <p className="text-sm font-semibold tracking-tight">TRPBB</p>
            <p className="truncate text-[11px] text-muted-foreground">
              Recorridos del Gran Concepción
            </p>
          </div>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2 rounded-md border-border/80 bg-background/70 transition-all duration-200"
          onClick={() => setPanelOpen((open) => !open)}
        >
          {panelOpen ? (
            <>
              <PanelLeftClose className="size-4" />
              Mapa
            </>
          ) : (
            <>
              <PanelLeftOpen className="size-4" />
              Líneas
            </>
          )}
        </Button>
      </header>

      <aside
        className={cn(
          "absolute top-[4.75rem] left-3 bottom-3 z-20 flex w-[min(calc(100%-1.5rem),26rem)] flex-col overflow-hidden rounded-2xl border border-border/70 bg-background/85 shadow-lg backdrop-blur-xl transition-all duration-200",
          panelOpen
            ? "translate-x-0 opacity-100"
            : "pointer-events-none -translate-x-[calc(100%+1.5rem)] opacity-0"
        )}
      >
        <div className="shrink-0 border-b border-border/70 px-4 py-3">
          <div className="grid grid-cols-2 rounded-lg bg-muted/80 p-1">
            <button
              type="button"
              onClick={() => setMode("lines")}
              className={cn(
                "rounded-md px-2 py-1.5 text-sm font-medium transition-colors duration-200",
                mode === "lines"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Recorridos
            </button>
            <button
              type="button"
              onClick={() => setMode("plan")}
              className={cn(
                "rounded-md px-2 py-1.5 text-sm font-medium transition-colors duration-200",
                mode === "plan"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Planificar
            </button>
          </div>
        </div>

        {mode === "plan" ? (
          <div className="min-h-0 flex-1">
            <TripPlanner
              selectedId={trip?.id ?? null}
              origin={origin}
              destination={destination}
              pickTarget={pickTarget}
              onOrigin={(place) => {
                setOrigin(place);
                if (place) setPickTarget(null);
              }}
              onDestination={(place) => {
                setDestination(place);
                if (place) setPickTarget(null);
              }}
              onPickTarget={setPickTarget}
              onSelect={handleTripSelect}
            />
          </div>
        ) : (
          <>
            <div className="relative space-y-3 border-b border-border/70 px-4 py-4">
              <h1 className="text-lg font-semibold tracking-tight">Líneas</h1>
              <RouteSearch
                resultCount={filteredLines.length}
                query={query}
                onQueryChange={handleQueryChange}
              />
            </div>

            <div
              className={cn(
                "min-h-0",
                selectedLine ? "h-40 shrink-0" : "flex-1"
              )}
            >
              <RouteList
                key={query.trim() ? "search" : "all"}
                lines={query.trim() ? filteredLines : lines}
                selectedLineId={selectedLineId}
                onSelectLine={handleSelectLine}
              />
            </div>

            {selectedLine && resolvedVariantId && (
              <div className="min-h-0 flex-1 overflow-hidden">
                <RouteDetail
                  line={selectedLine}
                  selectedVariantId={resolvedVariantId}
                  onSelectVariant={(variantId) => {
                    startTransition(() => setSelectedVariantId(variantId));
                  }}
                  buses={variantBuses}
                  liveStatus={live.status}
                  liveUpdatedAt={live.updatedAt}
                />
              </div>
            )}
          </>
        )}
      </aside>
    </div>
  );
}
