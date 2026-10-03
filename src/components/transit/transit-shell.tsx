"use client";

import { useCallback, useMemo, useState, useTransition } from "react";
import { PanelLeftClose } from "lucide-react";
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
  const [, startTransition] = useTransition();
  const [cameraNonce, setCameraNonce] = useState(0);
  const [focusedPlate, setFocusedPlate] = useState<string | null>(null);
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
  const visibleBuses = focusedPlate
    ? live.buses.filter((bus) => bus.plate === focusedPlate)
    : live.buses;
  const variantBuses = visibleBuses.filter((bus) => bus.direction === liveDirection);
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

  const handleSelectLine = (lineId: string, variantId?: string, plate?: string) => {
    if (lineId === selectedLineId && !variantId) {
      startTransition(() => {
        setSelectedLineId(null);
        setSelectedVariantId(null);
        setFocusedPlate(null);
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
      setFocusedPlate(plate ?? null);
      setPanelOpen(true);
    });
  };

  const handleQueryChange = (value: string) => {
    setQuery(value);
    if (value.trim()) return;
    startTransition(() => {
      setSelectedLineId(null);
      setSelectedVariantId(null);
      setFocusedPlate(null);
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
          onSelectLine={handleSelectLine}
          onClearLine={
            mode === "plan"
              ? undefined
              : () => {
                  if (!selectedLineId && !focusedPlate) return;
                  startTransition(() => {
                    setSelectedLineId(null);
                    setSelectedVariantId(null);
                    setFocusedPlate(null);
                  });
                }
          }
          pickTarget={mode === "plan" ? pickTarget : null}
          onPickPlace={(place) => {
            if (pickTarget === "origin") {
              setOrigin(place);
              if (!destination) {
                setPickTarget("destination");
                return;
              }
            } else if (pickTarget === "destination") {
              setDestination(place);
              if (!origin) {
                setPickTarget("origin");
                return;
              }
            }
            setPickTarget(null);
            setPanelOpen(true);
          }}
          onCancelPick={() => {
            setPickTarget(null);
            setPanelOpen(true);
          }}
          onHoldPlace={
            mode === "plan"
              ? (place) => {
                  if (!origin) {
                    setOrigin(place);
                    if (!destination) {
                      setPickTarget("destination");
                      setPanelOpen(false);
                      return;
                    }
                  } else {
                    setDestination(place);
                  }
                  setPickTarget(null);
                  setPanelOpen(true);
                }
              : undefined
          }
          holdHint={mode !== "plan" ? null : !origin ? "origin" : !destination ? "destination" : null}
          updatedAt={live.updatedAt}
          focusPlate={focusedPlate}
          cameraToken={`${origin?.id ?? ""}|${destination?.id ?? ""}|${selectedLineId ?? ""}|${resolvedVariantId ?? ""}|${focusedPlate ?? ""}|${cameraNonce}`}
        />
      </section>

      {!panelOpen && (
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          className="absolute top-3 left-3 z-30 flex h-10 items-center rounded-full border border-border/50 bg-background/70 px-4 text-sm font-semibold tracking-tight shadow-sm backdrop-blur-xl transition-colors hover:bg-background/90"
          aria-label="Abrir panel"
        >
          TRPBB
        </button>
      )}

      <aside
        className={cn(
          "absolute top-3 left-3 bottom-3 z-20 flex w-[min(calc(100%-1.5rem),22rem)] flex-col overflow-hidden rounded-2xl border border-border/50 bg-background/70 shadow-sm backdrop-blur-2xl transition-all duration-200",
          panelOpen
            ? "translate-x-0 opacity-100"
            : "pointer-events-none -translate-x-[calc(100%+1.5rem)] opacity-0"
        )}
      >
        <div className="flex shrink-0 items-center gap-1 px-2.5 pt-2 pb-1.5">
          <div className="flex min-w-0 flex-1 rounded-md bg-muted/50 p-0.5 text-[13px] font-medium">
            <button
              type="button"
              onClick={() => setMode("lines")}
              className={cn(
                "flex-1 rounded px-2 py-1 transition-colors",
                mode === "lines"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Líneas
            </button>
            <button
              type="button"
              onClick={() => setMode("plan")}
              className={cn(
                "flex-1 rounded px-2 py-1 transition-colors",
                mode === "plan"
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              Planificar
            </button>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Cerrar panel"
            onClick={() => setPanelOpen(false)}
          >
            <PanelLeftClose className="size-4" />
          </Button>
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
              onPickTarget={(target) => {
                setPickTarget(target);
                if (target) setPanelOpen(false);
              }}
              onSelect={handleTripSelect}
            />
          </div>
        ) : (
          <>
            <div className="shrink-0 px-3 pb-2">
              <RouteSearch
                resultCount={filteredLines.length}
                query={query}
                onQueryChange={handleQueryChange}
              />
            </div>

            <div className="min-h-0 flex-1">
              <RouteList
                key={query.trim() ? "search" : "all"}
                lines={query.trim() ? filteredLines : lines}
                selectedLineId={selectedLineId}
                onSelectLine={handleSelectLine}
              />
            </div>

            {selectedLine && resolvedVariantId && (
              <RouteDetail
                key={`${selectedLine.id}-${resolvedVariantId}`}
                line={selectedLine}
                selectedVariantId={resolvedVariantId}
                onSelectVariant={(variantId) => {
                  startTransition(() => {
                    setFocusedPlate(null);
                    setSelectedVariantId(variantId);
                  });
                }}
                buses={variantBuses}
                liveStatus={live.status}
              />
            )}
          </>
        )}
      </aside>
    </div>
  );
}
