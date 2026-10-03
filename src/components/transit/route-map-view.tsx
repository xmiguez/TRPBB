"use client";

import { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import {
  circle,
  circleMarker,
  Circle as LeafletCircle,
  CircleMarker as LeafletCircleMarker,
  DomEvent,
  layerGroup,
  type LatLngBoundsExpression,
  type LatLngExpression,
  type LeafletMouseEvent,
  type Map as LeafletMap,
} from "leaflet";
import { divIcon } from "leaflet";
import { Bus, LocateFixed, MapPin } from "lucide-react";
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { Button } from "@/components/ui/button";
import { MAP_STOPS, nearestStop, stopsForService, type MapStop } from "@/lib/map-stops";
import type { TripPlace } from "@/lib/plan-trip";
import { StopPanel } from "@/components/transit/stop-panel";
import { useAllLiveBuses } from "@/lib/use-live-buses";
import { usePredictedBuses } from "@/lib/use-predicted-buses";
import type {
  BusLine,
  LiveBus,
  RouteVariant,
  TripMapPath,
  TripMapPin,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const CITY_CENTER: LatLngExpression = [-36.827, -73.05];
const CARTO_KEY = process.env.NEXT_PUBLIC_CARTO_API_KEY ?? "";
const CARTO_POSITRON = `https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`;
const CARTO_DARK_MATTER = `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`;

type UserLocation = {
  lat: number;
  lng: number;
  accuracy: number;
};

type RouteMapViewProps = {
  line: BusLine | null;
  variant: RouteVariant | null;
  buses?: LiveBus[];
  tripPaths?: TripMapPath[];
  tripPins?: TripMapPin[];
  onSelectLine?: (lineId: string, variantId: string, plate?: string) => void;
  onClearLine?: () => void;
  pickTarget?: "origin" | "destination" | null;
  onPickPlace?: (place: TripPlace) => void;
  onCancelPick?: () => void;
  onHoldPlace?: (place: TripPlace) => void;
  holdHint?: "origin" | "destination" | null;
  cameraToken?: string;
  focusPlate?: string | null;
  updatedAt?: string | null;
};

export function RouteMapView({
  line,
  variant,
  buses = [],
  tripPaths = [],
  tripPins = [],
  onSelectLine,
  onClearLine,
  pickTarget = null,
  onPickPlace,
  onCancelPick,
  onHoldPlace,
  holdHint = null,
  cameraToken = "city",
  focusPlate = null,
}: RouteMapViewProps) {
  const darkMap = useDarkMap();
  const color = readableRouteColor(line?.color ?? "#1e293b", darkMap);
  const [showAllBuses, setShowAllBuses] = useState(false);
  const fleet = useAllLiveBuses(showAllBuses);
  const fleetMode = showAllBuses && (fleet.status === "live" || fleet.buses.length > 0);
  const mapBuses = useMemo(() => {
    if (fleetMode) return fleet.buses;
    if (!focusPlate) return buses;
    const fromLive = buses.filter((bus) => bus.plate === focusPlate);
    if (fromLive.length > 0) return fromLive;
    return fleet.buses.filter((bus) => bus.plate === focusPlate);
  }, [buses, fleet.buses, fleetMode, focusPlate]);
  const predictedBuses = usePredictedBuses(mapBuses, line, variant);
  const focusedBus = focusPlate
    ? (predictedBuses.find((bus) => bus.plate === focusPlate) ?? null)
    : null;
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [tracking, setTracking] = useState(false);
  const [followUser, setFollowUser] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const userLocationRef = useRef<UserLocation | null>(null);
  const [selectedStop, setSelectedStop] = useState<MapStop | null>(null);
  const skipMapClear = useRef(false);
  const ignoreNextClick = useRef(false);
  const mapRef = useRef<LeafletMap | null>(null);
  const coarsePointer = useCoarsePointer();
  const pickSnap = coarsePointer ? 150 : 80;

  useEffect(() => {
    if (focusPlate) setShowAllBuses(false);
  }, [focusPlate]);

  const openBusRoute = useCallback(
    (bus: LiveBus) => {
      const lineId = bus.lineId ?? line?.id;
      const variantId =
        bus.code && bus.direction ? `${bus.code}-${bus.direction}` : variant?.id;
      if (!lineId || !variantId) return;
      setShowAllBuses(false);
      onSelectLine?.(lineId, variantId, bus.plate);
    },
    [line?.id, onSelectLine, variant?.id]
  );

  const chooseStop = useCallback((stop: MapStop) => {
    if (ignoreNextClick.current) {
      ignoreNextClick.current = false;
      return;
    }
    if (pickTarget && onPickPlace) {
      onPickPlace(placeFromLatLng(stop.lat, stop.lng, pickSnap, stop));
      return;
    }
    skipMapClear.current = true;
    setSelectedStop(stop);
  }, [onPickPlace, pickSnap, pickTarget]);
  const handleMapClick = useCallback(
    (event: LeafletMouseEvent) => {
      if (ignoreNextClick.current) {
        ignoreNextClick.current = false;
        return;
      }
      if (pickTarget && onPickPlace) {
        if (coarsePointer) return;
        const { lat, lng } = event.latlng;
        onPickPlace(placeFromLatLng(lat, lng, pickSnap));
        return;
      }
      if (skipMapClear.current) {
        skipMapClear.current = false;
        return;
      }
      setSelectedStop(null);
      onClearLine?.();
    },
    [coarsePointer, onClearLine, onPickPlace, pickSnap, pickTarget]
  );
  const handleHold = useCallback(
    (lat: number, lng: number) => {
      if (!onHoldPlace) return;
      ignoreNextClick.current = true;
      onHoldPlace(placeFromLatLng(lat, lng, pickSnap));
    },
    [onHoldPlace, pickSnap]
  );
  const confirmPickAtCenter = useCallback(() => {
    const center = mapRef.current?.getCenter();
    if (!center || !onPickPlace) return;
    onPickPlace(placeFromLatLng(center.lat, center.lng, pickSnap));
  }, [onPickPlace, pickSnap]);
  const positions = useMemo(
    () => (variant?.path ?? []).map((point) => [point.lat, point.lng] as LatLngExpression),
    [variant]
  );
  const tripFit = useMemo(() => {
    const pathPoints = tripPaths.flatMap((path) =>
      path.points.map((point) => [point.lat, point.lng] as LatLngExpression)
    );
    const pinPoints = tripPins.map(
      (pin) => [pin.lat, pin.lng] as LatLngExpression
    );
    return [...pathPoints, ...pinPoints];
  }, [tripPaths, tripPins]);
  const tripLines = useMemo(
    () =>
      tripPaths.map((path) => ({
        color: path.color,
        positions: path.points.map((point) => [point.lat, point.lng] as LatLngExpression),
      })),
    [tripPaths]
  );

  useEffect(() => {
    if (!tracking) {
      setUserLocation(null);
      userLocationRef.current = null;
      setLocating(false);
      setFollowUser(false);
      return;
    }
    if (!navigator.geolocation) {
      setLocationError("Este navegador no entrega la ubicación.");
      setTracking(false);
      return;
    }

    setLocating(true);
    setLocationError(null);
    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        const next = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        };
        userLocationRef.current = next;
        setUserLocation(next);
        setLocating(false);
      },
      () => {
        if (userLocationRef.current) return;
        setLocating(false);
        setLocationError("No se pudo usar tu ubicación. Revisa el permiso del navegador.");
        setTracking(false);
      },
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [tracking]);

  const toggleMyLocation = () => {
    if (!tracking) {
      setFollowUser(true);
      setFocusToken((token) => token + 1);
      setTracking(true);
      return;
    }
    if (!followUser) {
      setFollowUser(true);
      setFocusToken((token) => token + 1);
      return;
    }
    setTracking(false);
  };

  const mapStatus = fleetMode
    ? mapBuses.length > 0
      ? `${mapBuses.length} micros`
      : "Todas las micros"
    : focusPlate
      ? focusPlate
      : line && variant
        ? `${line.code} · ${variant.id.endsWith("-R") ? "Vuelta" : "Ida"}`
        : null;

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-[#f2f2ea] dark:bg-[#242424]"
    >
      <MapContainer
        center={CITY_CENTER}
        zoom={12}
        className="h-full w-full"
        style={{ height: "100%", width: "100%" }}
        zoomControl={false}
        attributionControl={false}
        scrollWheelZoom={false}
        zoomSnap={0}
        zoomDelta={0.5}
      >
        <SmoothWheelZoom />
        <TileLayer
          key={darkMap ? "carto-dark" : "carto-positron"}
          url={darkMap ? CARTO_DARK_MATTER : CARTO_POSITRON}
          maxZoom={20}
          keepBuffer={4}
        />
        <MapFrame
          positions={tripFit.length ? tripFit : positions}
          cameraToken={cameraToken}
          skipFit={Boolean(focusPlate)}
        />
        <MapCursor picking={Boolean(pickTarget)} />
        <BindMap mapRef={mapRef} />
        <MapBackgroundClick onClick={handleMapClick} />
        <MapHold enabled={Boolean(onHoldPlace) && !pickTarget} onHold={handleHold} />
        <FocusUser
          location={userLocation}
          follow={tracking && followUser}
          token={focusToken}
          onUserMove={() => setFollowUser(false)}
        />
        <UserLocationLayer location={userLocation} />
        <FocusBus plate={focusPlate} bus={focusedBus} />
        {tripLines.length === 0 && positions.length > 1 && (
          <MemoRouteLine positions={positions} color={color} dark={darkMap} />
        )}
        {tripLines.map((path, index) => (
          <MemoRouteLine
            key={`${path.color}-${index}`}
            positions={path.positions}
            color={path.color}
            dark={darkMap}
          />
        ))}
        {tripPins.map((pin) => (
          <Marker
            key={`${pin.label}-${pin.lat}`}
            position={[pin.lat, pin.lng]}
            icon={pinIcon(pin.label, pin.color)}
            zIndexOffset={800}
          />
        ))}
        <StopLayer
          variant={variant}
          color={color}
          selectedStopId={selectedStop?.id ?? null}
          onSelect={chooseStop}
          dark={darkMap}
        />
        {predictedBuses.map((bus) => (
          <Marker
            key={bus.plate}
            position={[bus.lat, bus.lng]}
            icon={
              fleetMode
                ? fleetBusIcon(bus)
                : busMarkerIcon(bus, readableRouteColor(bus.color ?? color, darkMap))
            }
            zIndexOffset={900}
          >
            <Popup>
              <button
                type="button"
                className="block text-left"
                onClick={() => openBusRoute(bus)}
              >
                <span className="text-sm font-medium">
                  {bus.code ?? line?.code} · {bus.plate}
                </span>
                {(bus.operator ?? line?.operator) && (
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {bus.operator ?? line?.operator}
                  </span>
                )}
                <span className="mt-1 block text-xs text-muted-foreground">
                  {focusPlate === bus.plate ? "Siguiendo esta micro" : "Ver recorrido"}
                </span>
              </button>
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      {pickTarget && (
        <>
          {coarsePointer && (
            <div className="pointer-events-none absolute top-1/2 left-1/2 z-[550] -translate-x-1/2 -translate-y-full">
              <MapPin
                className="size-10 drop-shadow-md"
                strokeWidth={2.2}
                style={{
                  color: pickTarget === "origin" ? "#0f766e" : "#9f1239",
                  fill: pickTarget === "origin" ? "#0f766e" : "#9f1239",
                }}
              />
            </div>
          )}
          <div className="absolute inset-x-3 bottom-[calc(7.75rem+env(safe-area-inset-bottom))] z-[550] flex flex-col items-stretch gap-2 md:inset-x-auto md:right-3 md:bottom-3 md:w-[18rem]">
            <div className="rounded-2xl border border-border/50 bg-background/90 px-3 py-3 shadow-sm backdrop-blur-xl">
              <p className="text-sm font-medium">
                {pickTarget === "origin" ? "Origen" : "Destino"}
              </p>
              <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">
                {coarsePointer
                  ? "Mueve el mapa para centrar el punto, o toca un paradero."
                  : "Toca el mapa o un paradero."}
              </p>
              <div className="mt-2.5 flex gap-2">
                {coarsePointer && (
                  <Button
                    type="button"
                    className="h-10 min-h-10 flex-1 touch-manipulation rounded-full"
                    onClick={confirmPickAtCenter}
                  >
                    Usar este punto
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  className={cn(
                    "h-10 min-h-10 touch-manipulation rounded-full",
                    coarsePointer ? "px-4" : "flex-1"
                  )}
                  onClick={() => onCancelPick?.()}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
      {(mapStatus || holdHint) && !selectedStop && !pickTarget && (
        <div className="pointer-events-none absolute right-3 top-3 z-[500] rounded-full border border-border/40 bg-background/70 px-3 py-1 text-[11px] text-muted-foreground backdrop-blur-xl">
          {mapStatus && <span className="text-foreground">{mapStatus}</span>}
          {holdHint && (
            <span className={cn(mapStatus && "mt-0.5 block", "text-foreground")}>
              Mantén pulsado para marcar{" "}
              {holdHint === "origin" ? "el origen" : "el destino"}
            </span>
          )}
        </div>
      )}
      {selectedStop && (
        <StopPanel
          stop={selectedStop}
          onClose={() => setSelectedStop(null)}
          onSelectLine={(lineId, variantId) => onSelectLine?.(lineId, variantId)}
        />
      )}

      <div className="absolute right-3 bottom-[calc(7.5rem+env(safe-area-inset-bottom))] z-[500] flex max-w-[16rem] flex-col items-end gap-1.5 md:bottom-3">
        {locationError && (
          <p className="rounded-md border border-border/70 bg-background/95 px-2.5 py-1.5 text-right text-[11px] leading-snug text-foreground shadow-sm">
            {locationError}
          </p>
        )}
        {showAllBuses && fleet.status === "error" && (
          <p className="rounded-md border border-border/70 bg-background/95 px-2.5 py-1.5 text-right text-[11px] leading-snug text-foreground shadow-sm">
            No se pudieron cargar todas las micros.
          </p>
        )}
        <Button
          type="button"
          variant={showAllBuses ? "default" : "outline"}
          size="icon"
          aria-label={showAllBuses ? "Ocultar todas las micros" : "Ver todos los buses"}
          aria-pressed={showAllBuses}
          onClick={() => setShowAllBuses((open) => !open)}
          className={cn(
            "size-8 rounded-full border-border/40 shadow-none backdrop-blur-xl",
            !showAllBuses && "bg-background/70"
          )}
        >
          <Bus
            className={cn(
              "size-4",
              showAllBuses && fleet.status === "loading" && "animate-pulse"
            )}
          />
        </Button>
        <Button
          type="button"
          variant={tracking ? "default" : "outline"}
          size="icon"
          aria-label={
            tracking
              ? followUser
                ? "Dejar de seguir mi ubicación"
                : "Volver a centrar mi ubicación"
              : "Seguir mi ubicación"
          }
          aria-pressed={tracking}
          onClick={toggleMyLocation}
          className={cn(
            "size-8 rounded-full border-border/40 shadow-none backdrop-blur-xl",
            !tracking && "bg-background/70"
          )}
        >
          <LocateFixed className={cn("size-4", locating && "animate-pulse")} />
        </Button>
      </div>
    </div>
  );
}

function useCoarsePointer() {
  const [coarse, setCoarse] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(pointer: coarse)");
    const sync = () => setCoarse(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  return coarse;
}

function placeFromLatLng(
  lat: number,
  lng: number,
  snapMeters: number,
  stop?: MapStop
): TripPlace {
  const match = stop ?? nearestStop(lat, lng, snapMeters);
  if (match) {
    return {
      id: `stop:${match.id}`,
      label: match.name,
      lat: match.lat,
      lng: match.lng,
    };
  }
  return {
    id: `point:${lat.toFixed(5)},${lng.toFixed(5)}`,
    label: "Punto en el mapa",
    lat,
    lng,
  };
}

function BindMap({ mapRef }: { mapRef: { current: LeafletMap | null } }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
    return () => {
      mapRef.current = null;
    };
  }, [map, mapRef]);
  return null;
}

function useDarkMap() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const root = document.documentElement;
    const publish = () => setDark(root.classList.contains("dark"));
    publish();
    const observer = new MutationObserver(publish);
    observer.observe(root, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  return dark;
}

function readableRouteColor(color: string, dark: boolean) {
  if (!dark) return color;
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return color;
  const value = Number.parseInt(match[1], 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  if (luminance >= 0.42) return color;
  const mix = 0.62;
  const channel = (part: number) => Math.round(part + (255 - part) * mix);
  return `#${[channel(red), channel(green), channel(blue)]
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("")}`;
}

function RouteLine({
  positions,
  color,
  dark,
}: {
  positions: LatLngExpression[];
  color: string;
  dark: boolean;
}) {
  const stroke = readableRouteColor(color, dark);
  const keepRoute = useMemo(
    () => ({
      click: (event: LeafletMouseEvent) => {
        DomEvent.stopPropagation(event);
      },
    }),
    []
  );
  const halo = useMemo(
    () => ({
      color: dark ? "#f4f4f5" : "#ffffff",
      weight: 6,
      opacity: dark ? 0.22 : 0.45,
      lineJoin: "round" as const,
      lineCap: "round" as const,
    }),
    [dark]
  );
  const line = useMemo(
    () => ({
      color: stroke,
      weight: 3.5,
      opacity: 0.82,
      lineJoin: "round" as const,
      lineCap: "round" as const,
    }),
    [stroke]
  );
  return (
    <>
      <Polyline positions={positions} pathOptions={halo} eventHandlers={keepRoute} />
      <Polyline positions={positions} pathOptions={line} eventHandlers={keepRoute} />
    </>
  );
}

const MemoRouteLine = memo(RouteLine);

function MapHold({
  enabled,
  onHold,
}: {
  enabled: boolean;
  onHold: (lat: number, lng: number) => void;
}) {
  const map = useMap();
  const onHoldRef = useRef(onHold);
  onHoldRef.current = onHold;

  useEffect(() => {
    if (!enabled) return;
    const container = map.getContainer();
    let timer = 0;
    let start: { x: number; y: number; event: PointerEvent } | null = null;
    let last: PointerEvent | null = null;
    let lastHold = 0;

    const placeAt = (lat: number, lng: number) => {
      const now = Date.now();
      if (now - lastHold < 700) return;
      lastHold = now;
      onHoldRef.current(lat, lng);
    };
    const clear = () => {
      window.clearTimeout(timer);
      timer = 0;
      start = null;
      last = null;
    };
    const pointers = new Set<number>();
    const down = (event: PointerEvent) => {
      pointers.add(event.pointerId);
      if (pointers.size > 1) {
        clear();
        return;
      }
      if (event.pointerType === "mouse" && event.button !== 0) return;
      start = { x: event.clientX, y: event.clientY, event };
      last = event;
      timer = window.setTimeout(() => {
        if (!start || !last) return;
        const point = map.mouseEventToLatLng(last);
        placeAt(point.lat, point.lng);
        if (typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate(12);
        }
        clear();
      }, 450);
    };
    const move = (event: PointerEvent) => {
      if (!start) return;
      last = event;
      if (pointers.size > 1 || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 28) {
        clear();
      }
    };
    const up = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      clear();
    };
    const contextMenu = (event: LeafletMouseEvent) => {
      event.originalEvent?.preventDefault();
      placeAt(event.latlng.lat, event.latlng.lng);
    };
    const blockMenu = (event: Event) => event.preventDefault();

    container.addEventListener("pointerdown", down);
    container.addEventListener("pointermove", move);
    container.addEventListener("pointerup", up);
    container.addEventListener("pointercancel", up);
    container.addEventListener("contextmenu", blockMenu);
    map.on("contextmenu", contextMenu);
    return () => {
      clear();
      container.removeEventListener("pointerdown", down);
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerup", up);
      container.removeEventListener("pointercancel", up);
      container.removeEventListener("contextmenu", blockMenu);
      map.off("contextmenu", contextMenu);
    };
  }, [enabled, map]);

  return null;
}

function MapBackgroundClick({ onClick }: { onClick: (event: LeafletMouseEvent) => void }) {
  const map = useMap();

  useEffect(() => {
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [map, onClick]);

  return null;
}

function MapCursor({ picking }: { picking: boolean }) {
  const map = useMap();

  useEffect(() => {
    map.getContainer().style.cursor = picking ? "crosshair" : "";
    return () => {
      map.getContainer().style.cursor = "";
    };
  }, [map, picking]);

  return null;
}

const CONTEXT_ZOOM = 14;

function StopLayer({
  variant,
  color,
  selectedStopId,
  onSelect,
  dark,
}: {
  variant: RouteVariant | null;
  color: string;
  selectedStopId: string | null;
  onSelect: (stop: MapStop) => void;
  dark: boolean;
}) {
  const map = useMap();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const selectedStopIdRef = useRef(selectedStopId);
  selectedStopIdRef.current = selectedStopId;
  const colorRef = useRef(color);
  colorRef.current = color;
  const variantRef = useRef(variant);
  variantRef.current = variant;
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const syncRef = useRef(() => {});

  useEffect(() => {
    const group = layerGroup().addTo(map);
    const markers = new Map<string, { stop: MapStop; marker: LeafletCircleMarker }>();

    const styleFor = (kind: "context" | "route" | "endpoint", chosen: boolean) => {
      const zoom = map.getZoom();
      const close = zoom >= 16;
      const tint = colorRef.current;
      if (chosen) {
        return {
          radius: close ? 6 : 5,
          color: darkRef.current ? "#fafafa" : "#ffffff",
          weight: 1.25,
          fillColor: tint,
          fillOpacity: 0.95,
          bubblingMouseEvents: false as const,
        };
      }
      if (kind === "endpoint") {
        return {
          radius: close ? 5 : 4,
          color: darkRef.current ? "rgba(10,10,10,0.45)" : "rgba(255,255,255,0.7)",
          weight: 1,
          fillColor: tint,
          fillOpacity: 0.88,
          bubblingMouseEvents: false as const,
        };
      }
      if (kind === "route") {
        return {
          radius: close ? 3.2 : 2.4,
          weight: 0,
          color: tint,
          fillColor: tint,
          fillOpacity: 0.62,
          bubblingMouseEvents: false as const,
        };
      }
      const ink = darkRef.current ? "#d4d4d4" : "#525252";
      return {
        radius: close ? 2.5 : 2,
        weight: 0,
        color: ink,
        fillColor: ink,
        fillOpacity: darkRef.current ? 0.28 : 0.32,
        bubblingMouseEvents: false as const,
      };
    };

    const sync = () => {
      const zoom = map.getZoom();
      const bounds = map.getBounds().pad(0.12);
      const wanted = new Map<
        string,
        { stop: MapStop; kind: "context" | "route" | "endpoint" }
      >();

      const routeStops = variantRef.current
        ? stopsForService(variantRef.current.id)
        : [];
      if (routeStops.length > 0) {
        routeStops.forEach((stop, index) => {
          if (!bounds.contains([stop.lat, stop.lng])) return;
          wanted.set(stop.id, {
            stop,
            kind:
              index === 0 || index === routeStops.length - 1
                ? "endpoint"
                : "route",
          });
        });
      }

      if (zoom >= CONTEXT_ZOOM) {
        for (const stop of MAP_STOPS) {
          if (wanted.has(stop.id)) continue;
          if (!bounds.contains([stop.lat, stop.lng])) continue;
          wanted.set(stop.id, { stop, kind: "context" });
        }
      }

      for (const [id, entry] of markers) {
        if (wanted.has(id)) continue;
        group.removeLayer(entry.marker);
        markers.delete(id);
      }

      for (const [id, item] of wanted) {
        const chosen = id === selectedStopIdRef.current;
        const style = styleFor(item.kind, chosen);
        const existing = markers.get(id);
        if (existing) {
          existing.marker.setStyle(style);
          continue;
        }
        const marker = circleMarker([item.stop.lat, item.stop.lng], style);
        marker.bindTooltip(item.stop.name, {
          direction: "top",
          offset: [0, -4],
          opacity: 0.92,
        });
        marker.on("click", (event: LeafletMouseEvent) => {
          DomEvent.stopPropagation(event);
          onSelectRef.current(item.stop);
        });
        group.addLayer(marker);
        markers.set(id, { stop: item.stop, marker });
      }
    };

    syncRef.current = sync;
    sync();
    map.on("moveend", sync);
    map.on("zoomend", sync);
    return () => {
      map.off("moveend", sync);
      map.off("zoomend", sync);
      group.remove();
    };
  }, [map]);

  useEffect(() => {
    syncRef.current();
  }, [variant, color, selectedStopId, dark]);

  return null;
}

function SmoothWheelZoom() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    const view = map as typeof map & {
      _stop: () => void;
      _moveStart: (zoomChanged: boolean, noMoveStart: boolean) => void;
      _move: (center: ReturnType<typeof map.getCenter>, zoom: number) => void;
      _moveEnd: (zoomChanged: boolean) => void;
    };

    let wheeling = false;
    let moved = false;
    let frame = 0;
    let timeout = 0;
    let goalZoom = map.getZoom();
    let prevZoom = map.getZoom();
    let prevCenter = map.getCenter();
    let centerPoint = map.getSize().divideBy(2);
    let wheelPoint = centerPoint;
    let wheelLatLng = map.getCenter();

    const update = () => {
      if (!prevCenter.equals(map.getCenter()) || prevZoom !== map.getZoom()) return;

      const zoom = Math.round((map.getZoom() + (goalZoom - map.getZoom()) * 0.35) * 100) / 100;
      const delta = wheelPoint.subtract(centerPoint);
      const center =
        delta.x === 0 && delta.y === 0
          ? map.getCenter()
          : map.unproject(map.project(wheelLatLng, zoom).subtract(delta), zoom);

      if (!moved) {
        view._moveStart(true, false);
        moved = true;
      }

      view._move(center, zoom);
      prevCenter = map.getCenter();
      prevZoom = map.getZoom();
      frame = window.requestAnimationFrame(update);
    };

    const onWheel = (event: WheelEvent) => {
      const delta = DomEvent.getWheelDelta(event);
      if (!delta) return;
      DomEvent.preventDefault(event);

      if (!wheeling) {
        wheeling = true;
        moved = false;
        view._stop();
        goalZoom = map.getZoom();
        prevZoom = map.getZoom();
        prevCenter = map.getCenter();
        centerPoint = map.getSize().divideBy(2);
        frame = window.requestAnimationFrame(update);
      }

      goalZoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), goalZoom + delta / 90));
      wheelPoint = map.mouseEventToContainerPoint(event);
      wheelLatLng = map.containerPointToLatLng(wheelPoint);

      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        wheeling = false;
        window.cancelAnimationFrame(frame);
        if (moved) view._moveEnd(true);
      }, 180);
    };

    container.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      container.removeEventListener("wheel", onWheel);
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [map]);

  return null;
}

function frameSignature(positions: LatLngExpression[]) {
  if (positions.length === 0) return "city";
  const point = (value: LatLngExpression) => {
    if (Array.isArray(value)) return `${Number(value[0]).toFixed(4)},${Number(value[1]).toFixed(4)}`;
    return `${Number(value.lat).toFixed(4)},${Number(value.lng).toFixed(4)}`;
  };
  const middle = positions[Math.floor(positions.length / 2)];
  return `${positions.length}:${point(positions[0])}:${point(middle)}:${point(positions[positions.length - 1])}`;
}

function MapFrame({
  positions,
  cameraToken,
  skipFit = false,
}: {
  positions: LatLngExpression[];
  cameraToken: string;
  skipFit?: boolean;
}) {
  const map = useMap();
  const userMoved = useRef(false);
  const programmatic = useRef(false);
  const positionsRef = useRef(positions);
  positionsRef.current = positions;

  useEffect(() => {
    const container = map.getContainer();
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [map]);

  useEffect(() => {
    const mark = () => {
      if (!programmatic.current) userMoved.current = true;
    };
    map.on("dragstart", mark);
    map.on("zoomstart", mark);
    return () => {
      map.off("dragstart", mark);
      map.off("zoomstart", mark);
    };
  }, [map]);

  const fitted = useRef("");

  const showPositions = (next: LatLngExpression[], force: boolean) => {
    const signature = frameSignature(next);
    if (!force && (userMoved.current || signature === fitted.current)) return;
    if (next.length === 0) return;
    fitted.current = signature;
    programmatic.current = true;
    const release = () => {
      programmatic.current = false;
    };
    map.once("moveend", release);
    window.setTimeout(release, 700);
    if (next.length === 1) {
      const [lat, lng] = next[0] as [number, number];
      map.flyTo([lat, lng], 16, { duration: 0.45 });
      return;
    }
    map.fitBounds(next as LatLngBoundsExpression, { padding: [40, 40], maxZoom: 16 });
  };

  useEffect(() => {
    if (skipFit) {
      userMoved.current = true;
      return;
    }
    userMoved.current = false;
    showPositions(positionsRef.current, true);
  }, [cameraToken, map, skipFit]);

  useEffect(() => {
    showPositions(positions, false);
  }, [map, positions]);

  return null;
}

function FocusBus({
  plate,
  bus,
}: {
  plate: string | null;
  bus: LiveBus | null;
}) {
  const map = useMap();
  const seen = useRef("");

  useEffect(() => {
    if (!plate) {
      seen.current = "";
      return;
    }
    if (!bus || bus.plate !== plate || seen.current === plate) return;
    seen.current = plate;
    map.flyTo([bus.lat, bus.lng], Math.max(map.getZoom(), 15), { duration: 0.45 });
  }, [bus, map, plate]);

  return null;
}

function mapZooming(map: LeafletMap) {
  const view = map as LeafletMap & { _zooming?: boolean; _animatingZoom?: boolean };
  return Boolean(view._zooming || view._animatingZoom);
}

function UserLocationLayer({ location }: { location: UserLocation | null }) {
  const map = useMap();
  const accuracyRef = useRef<LeafletCircle | null>(null);
  const dotRef = useRef<LeafletCircleMarker | null>(null);
  const pendingRef = useRef<UserLocation | null>(null);
  const zoomingRef = useRef(false);

  const apply = (next: UserLocation) => {
    const latlng: [number, number] = [next.lat, next.lng];
    const radius = Math.max(next.accuracy, 20);
    if (!accuracyRef.current || !dotRef.current) {
      accuracyRef.current = circle(latlng, {
        radius,
        color: "#2563eb",
        weight: 1,
        fillColor: "#2563eb",
        fillOpacity: 0.12,
        interactive: false,
      }).addTo(map);
      dotRef.current = circleMarker(latlng, {
        radius: 8,
        color: "#ffffff",
        weight: 3,
        fillColor: "#2563eb",
        fillOpacity: 1,
        bubblingMouseEvents: false,
      }).addTo(map);
      dotRef.current.bindTooltip("Tu ubicación", { direction: "top", offset: [0, -8] });
      return;
    }
    accuracyRef.current.setLatLng(latlng);
    accuracyRef.current.setRadius(radius);
    dotRef.current.setLatLng(latlng);
  };

  const clear = () => {
    accuracyRef.current?.remove();
    dotRef.current?.remove();
    accuracyRef.current = null;
    dotRef.current = null;
    pendingRef.current = null;
  };

  useEffect(() => {
    const start = () => {
      zoomingRef.current = true;
    };
    const end = () => {
      zoomingRef.current = false;
      if (pendingRef.current) {
        apply(pendingRef.current);
        pendingRef.current = null;
      }
    };
    map.on("zoomstart", start);
    map.on("zoomend", end);
    map.on("moveend", end);
    return () => {
      map.off("zoomstart", start);
      map.off("zoomend", end);
      map.off("moveend", end);
      clear();
    };
  }, [map]);

  useEffect(() => {
    if (!location) {
      clear();
      return;
    }
    if (zoomingRef.current || mapZooming(map)) {
      pendingRef.current = location;
      return;
    }
    apply(location);
  }, [location, map]);

  return null;
}

function FocusUser({
  location,
  follow,
  token,
  onUserMove,
}: {
  location: UserLocation | null;
  follow: boolean;
  token: number;
  onUserMove: () => void;
}) {
  const map = useMap();
  const onUserMoveRef = useRef(onUserMove);
  onUserMoveRef.current = onUserMove;
  const didFly = useRef(false);
  const lastToken = useRef(token);
  const programmatic = useRef(false);

  useEffect(() => {
    const mark = () => {
      if (!programmatic.current) onUserMoveRef.current();
    };
    map.on("dragstart", mark);
    return () => {
      map.off("dragstart", mark);
    };
  }, [map]);

  useEffect(() => {
    if (!follow) {
      didFly.current = false;
      return;
    }
    if (!location) return;
    if (mapZooming(map)) return;
    const recenter = token !== lastToken.current;
    lastToken.current = token;
    programmatic.current = true;
    const release = () => {
      programmatic.current = false;
    };
    map.once("moveend", release);
    window.setTimeout(release, 700);
    if (!didFly.current || recenter) {
      didFly.current = true;
      map.flyTo([location.lat, location.lng], Math.max(map.getZoom(), 16), {
        duration: 0.55,
      });
      return;
    }
    const here = map.getCenter();
    if (map.distance(here, [location.lat, location.lng]) < 10) return;
    map.panTo([location.lat, location.lng], { animate: false });
  }, [follow, location, map, token]);

  return null;
}

function pinIcon(label: string, color: string) {
  return divIcon({
    className: "live-bus-icon",
    iconSize: [72, 24],
    iconAnchor: [36, 12],
    html: `<div style="display:flex;align-items:center;height:24px;padding:0 8px;border-radius:999px;background:${color};color:#fff;font:600 11px/1 ui-sans-serif,system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 4px rgba(15,23,42,.35)">${label}</div>`,
  });
}

function fleetBusIcon(bus: LiveBus) {
  const color = bus.color ?? "#1e293b";
  const label = bus.code ?? bus.plate;
  const width = Math.max(36, 10 + label.length * 7);
  return divIcon({
    className: "live-bus-icon",
    iconSize: [width, 18],
    iconAnchor: [width / 2, 9],
    html: `<div style="display:flex;align-items:center;justify-content:center;height:18px;padding:0 6px;border-radius:999px;background:${color};color:#fff;font:700 10px/1 ui-sans-serif,system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 3px rgba(15,23,42,.4)">${label}</div>`,
  });
}

function busMarkerIcon(bus: LiveBus, color: string) {
  const bearing = Number.isFinite(bus.bearing) ? bus.bearing : 0;
  return divIcon({
    className: "live-bus-icon",
    iconSize: [72, 58],
    iconAnchor: [36, 22],
    html: `<div style="display:flex;width:72px;flex-direction:column;align-items:center;gap:2px">
      <div style="transform:rotate(${bearing}deg);filter:drop-shadow(0 1px 2px rgba(15,23,42,.45))">
        <svg width="28" height="36" viewBox="0 0 28 36" aria-hidden="true">
          <polygon points="14,1 22,9 6,9" fill="${color}"/>
          <rect x="3" y="8" width="22" height="26" rx="6" fill="${color}" stroke="#ffffff" stroke-width="2"/>
          <rect x="6" y="12" width="16" height="7" rx="1.5" fill="#ffffff"/>
          <rect x="6" y="21" width="16" height="8" rx="1.5" fill="#ffffff" opacity="0.45"/>
        </svg>
      </div>
      <span style="max-width:72px;overflow:hidden;text-overflow:ellipsis;border-radius:999px;background:#0f172a;padding:2px 6px;color:#f8fafc;font:600 10px/1 ui-sans-serif,system-ui,sans-serif;white-space:nowrap">${bus.plate}</span>
    </div>`,
  });
}
