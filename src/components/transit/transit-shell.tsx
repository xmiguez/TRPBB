"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import { Bus, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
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
  const liveDirection = tripLive
    ? tripLive.serviceId.endsWith("-R")
      ? "R"
      : "I"
    : selectedVariant
      ? selectedVariant.id.endsWith("-R")
        ? "R"
        : "I"
      : null;
  const liveRoute =
    mode === "plan" ? (tripLive?.code ?? null) : (selectedLine?.code ?? null);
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
    <div className="flex h-dvh min-h-0 flex-col bg-background text-foreground">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-border/80 px-4 md:px-5">
        <div className="flex items-center gap-3">
          <div className="flex size-8 items-center justify-center rounded-md border border-border/80 bg-primary text-primary-foreground">
            <Bus className="size-4" aria-hidden />
          </div>
          <div className="leading-tight">
            <p className="text-sm font-semibold tracking-tight">TRPBB</p>
            <p className="text-[11px] text-muted-foreground">
              Recorridos del Gran Concepción
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-2 rounded-md border-border/80 transition-all duration-200 md:hidden"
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
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Panel izquierdo */}
        <aside
          className={cn(
            "absolute inset-y-0 left-0 z-20 flex w-full max-w-full flex-col border-r border-border/80 bg-background transition-all duration-200 md:static md:w-[420px] md:max-w-[42vw] md:translate-x-0",
            panelOpen
              ? "translate-x-0"
              : "-translate-x-full md:translate-x-0"
          )}
        >
          <div className="shrink-0 border-b border-border/70 px-4 py-3">
            <div className="grid grid-cols-2 rounded-lg bg-muted p-1">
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
                <div>
                  <h1 className="text-lg font-semibold tracking-tight">Líneas</h1>
                  <p className="mt-0.5 text-sm text-muted-foreground">
                    {lines.length} recorridos del Gran Concepción, agrupados por empresa.
                  </p>
                </div>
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

        <Separator orientation="vertical" className="hidden md:block" />

        {/* Panel derecho: mapa */}
        <section className="relative z-0 min-h-0 min-w-0 flex-1 overflow-hidden">
          <RouteMap
            line={
              mode === "plan"
                ? (lines.find((line) => line.id === trip?.legs[0]?.lineId) ?? null)
                : selectedLine
            }
            variant={
              mode === "plan"
                ? (lines
                    .find((line) => line.id === trip?.legs[0]?.lineId)
                    ?.variants.find(
                      (variant) => variant.id === trip?.legs[0]?.serviceId
                    ) ?? null)
                : selectedVariant
            }
            buses={live.buses}
            tripPaths={tripPaths}
            tripPins={tripPins}
            isTransitioning={isPending}
            onSelectLine={handleSelectLine}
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
            cameraToken={`${mode}|${origin?.id ?? ""}|${destination?.id ?? ""}|${selectedLineId ?? ""}|${resolvedVariantId ?? ""}|${cameraNonce}`}
          />

          {!panelOpen && (
            <Button
              type="button"
              size="sm"
              className="absolute left-4 top-16 z-10 rounded-md shadow-sm transition-all duration-200 md:hidden"
              onClick={() => setPanelOpen(true)}
            >
              <PanelLeftOpen className="size-4" />
              Ver líneas
            </Button>
          )}
        </section>
      </div>
    </div>
  );
}
