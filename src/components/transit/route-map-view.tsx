"use client";

import { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import {
  circleMarker,
  CircleMarker as LeafletCircleMarker,
  DomEvent,
  layerGroup,
  svg,
  type LatLng,
  type LatLngBoundsExpression,
  type LatLngExpression,
  type LeafletMouseEvent,
  type Map as LeafletMap,
} from "leaflet";
import { divIcon } from "leaflet";
import { Bus, Compass, LocateFixed } from "lucide-react";
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  Tooltip,
  ZoomControl,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { createPortal } from "react-dom";
import { Button } from "@/components/ui/button";
import { MAP_STOPS, nearestStop, stopAt, type MapStop } from "@/lib/map-stops";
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
const overlayRenderer = svg({ padding: 1 });

type UserLocation = {
  lat: number;
  lng: number;
  accuracy: number;
};

const STOP_ZOOM = 14;

type RouteMapViewProps = {
  line: BusLine | null;
  variant: RouteVariant | null;
  buses?: LiveBus[];
  tripPaths?: TripMapPath[];
  tripPins?: TripMapPin[];
  isTransitioning?: boolean;
  onSelectLine?: (lineId: string, variantId: string) => void;
  onClearLine?: () => void;
  pickTarget?: "origin" | "destination" | null;
  onPickPlace?: (place: TripPlace) => void;
  onHoldPlace?: (place: TripPlace) => void;
  holdHint?: "origin" | "destination" | null;
  cameraToken?: string;
  updatedAt?: string | null;
};

export function RouteMapView({
  line,
  variant,
  buses = [],
  tripPaths = [],
  tripPins = [],
  isTransitioning = false,
  onSelectLine,
  onClearLine,
  pickTarget = null,
  onPickPlace,
  onHoldPlace,
  holdHint = null,
  cameraToken = "city",
  updatedAt = null,
}: RouteMapViewProps) {
  const darkMap = useDarkMap();
  const color = readableRouteColor(line?.color ?? "#1e293b", darkMap);
  const [showAllBuses, setShowAllBuses] = useState(false);
  const fleet = useAllLiveBuses(showAllBuses);
  const fleetMode = showAllBuses && (fleet.status === "live" || fleet.buses.length > 0);
  const mapBuses = fleetMode ? fleet.buses : buses;
  const predictedBuses = usePredictedBuses(mapBuses, line, variant);
  const mapUpdatedAt = fleetMode ? fleet.updatedAt : updatedAt;
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const [selectedStop, setSelectedStop] = useState<MapStop | null>(null);
  const [showStops, setShowStops] = useState(false);
  const [compassHost, setCompassHost] = useState<HTMLDivElement | null>(null);
  const skipMapClear = useRef(false);
  const ignoreNextClick = useRef(false);
  const chooseStop = useCallback((stop: MapStop) => {
    if (ignoreNextClick.current) {
      ignoreNextClick.current = false;
      return;
    }
    if (pickTarget && onPickPlace) {
      onPickPlace({
        id: `stop:${stop.id}`,
        label: stop.name,
        lat: stop.lat,
        lng: stop.lng,
      });
      return;
    }
    skipMapClear.current = true;
    setSelectedStop(stop);
  }, [onPickPlace, pickTarget]);
  const handleMapClick = useCallback(
    (event: LeafletMouseEvent) => {
      if (ignoreNextClick.current) {
        ignoreNextClick.current = false;
        return;
      }
      if (pickTarget && onPickPlace) {
        const { lat, lng } = event.latlng;
        const stop = nearestStop(lat, lng, 80);
        onPickPlace(
          stop
            ? { id: `stop:${stop.id}`, label: stop.name, lat: stop.lat, lng: stop.lng }
            : {
                id: `point:${lat.toFixed(5)},${lng.toFixed(5)}`,
                label: "Punto en el mapa",
                lat,
                lng,
              }
        );
        return;
      }
      if (skipMapClear.current) {
        skipMapClear.current = false;
        return;
      }
      setSelectedStop(null);
      onClearLine?.();
    },
    [onClearLine, onPickPlace, pickTarget]
  );
  const handleHold = useCallback(
    (lat: number, lng: number) => {
      if (!onHoldPlace) return;
      ignoreNextClick.current = true;
      const stop = nearestStop(lat, lng, 80);
      onHoldPlace(
        stop
          ? { id: `stop:${stop.id}`, label: stop.name, lat: stop.lat, lng: stop.lng }
          : {
              id: `point:${lat.toFixed(5)},${lng.toFixed(5)}`,
              label: "Punto en el mapa",
              lat,
              lng,
            }
      );
    },
    [onHoldPlace]
  );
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

  const showMyLocation = () => {
    if (!navigator.geolocation) {
      setLocationError("Este navegador no entrega la ubicación.");
      return;
    }

    setLocating(true);
    setLocationError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setUserLocation({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        });
        setFocusToken((token) => token + 1);
        setLocating(false);
      },
      () => {
        setLocating(false);
        setLocationError("No se pudo usar tu ubicación. Revisa el permiso del navegador.");
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 15000 }
    );
  };

  return (
    <div
      className={cn(
        "relative h-full w-full overflow-hidden bg-[#e8e9eb] dark:bg-[#0b0d10]",
        isTransitioning && "opacity-70"
      )}
    >
      <MapContainer
        center={CITY_CENTER}
        zoom={12}
        className="h-full w-full"
        style={{ height: "100%", width: "100%" }}
        zoomControl={false}
        scrollWheelZoom
        zoomSnap={0}
        zoomDelta={0.5}
        rotate
        touchRotate
        shiftKeyRotate
        rotateControl={false}
        compassBearing={false}
        fadeAnimation={false}
        renderer={overlayRenderer}
      >
        <ZoomControl position="bottomright" />
        <SmoothDesktopZoom />
        <MapCompass host={compassHost} />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          updateWhenZooming={false}
          keepBuffer={6}
        />
        <MapFrame positions={tripFit.length ? tripFit : positions} cameraToken={cameraToken} />
        <MapCursor picking={Boolean(pickTarget)} />
        <MapZoom onStopsVisible={setShowStops} />
        <MapBackgroundClick onClick={handleMapClick} />
        <MapHold enabled={Boolean(onHoldPlace)} onHold={handleHold} />
        <FocusUser location={userLocation} token={focusToken} />
        {userLocation && (
          <>
            <Circle
              center={[userLocation.lat, userLocation.lng]}
              radius={Math.max(userLocation.accuracy, 20)}
              pathOptions={{
                color: "#2563eb",
                weight: 1,
                fillColor: "#2563eb",
                fillOpacity: 0.12,
              }}
            />
            <CircleMarker
              center={[userLocation.lat, userLocation.lng]}
              radius={8}
              pathOptions={{
                color: "#ffffff",
                weight: 3,
                fillColor: "#2563eb",
                fillOpacity: 1,
              }}
            >
              <Tooltip direction="top" offset={[0, -8]}>
                Tu ubicación
              </Tooltip>
            </CircleMarker>
          </>
        )}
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
          selectedCode={line?.code ?? null}
          selectedStopId={selectedStop?.id ?? null}
          showAll={showStops}
          onSelect={chooseStop}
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
            rotateWithView={!fleetMode}
            zIndexOffset={900}
          >
            <Popup>
              {fleetMode && bus.lineId && bus.code ? (
                <button
                  type="button"
                  className="block text-left"
                  onClick={() => {
                    if (!bus.lineId || !bus.code) return;
                    onSelectLine?.(bus.lineId, `${bus.code}-${bus.direction}`);
                  }}
                >
                  <span className="text-sm font-medium">
                    {bus.code} · {bus.plate}
                  </span>
                  {bus.operator && (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {bus.operator}
                    </span>
                  )}
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Ver recorrido
                  </span>
                </button>
              ) : (
                <>
                  <span className="text-sm font-medium">
                    {bus.code ?? line?.code} · {bus.plate}
                  </span>
                  {(bus.operator ?? line?.operator) && (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {bus.operator ?? line?.operator}
                    </span>
                  )}
                </>
              )}
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      <div className="pointer-events-none absolute right-3 top-3 z-[500] rounded-md border border-border/70 bg-background/90 px-2.5 py-1.5 text-[11px] font-medium tracking-wide text-muted-foreground shadow-sm backdrop-blur-sm">
        {fleetMode ? (
          <span className="text-foreground">
            Todas las micros
            {mapBuses.length > 0 && (
              <span className="text-muted-foreground">
                <span className="mx-1.5 text-border">|</span>
                {mapBuses.length} {mapBuses.length === 1 ? "micro" : "micros"}
              </span>
            )}
          </span>
        ) : line && variant ? (
          <span className="text-foreground">
            {line.code}
            <span className="mx-1.5 text-border">|</span>
            {line.operator}
            <span className="mx-1.5 text-border">|</span>
            {variant.code}
            {mapBuses.length > 0 && (
              <span className="text-muted-foreground">
                <span className="mx-1.5 text-border">|</span>
                {mapBuses.length} {mapBuses.length === 1 ? "micro" : "micros"}
              </span>
            )}
          </span>
        ) : (
          "Gran Concepción"
        )}
        {pickTarget && (
          <span className="mt-1 block font-normal text-foreground">
            Toca el mapa para marcar {pickTarget === "origin" ? "el origen" : "el destino"}
          </span>
        )}
        {!pickTarget && holdHint && (
          <span className="mt-1 block font-normal text-foreground">
            Mantén pulsado el mapa para marcar {holdHint === "origin" ? "el origen" : "el destino"}
          </span>
        )}
        {mapUpdatedAt && (
          <span className="mt-1 block font-normal tabular-nums">
            {new Date(mapUpdatedAt).toLocaleTimeString("es-CL", {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            })}
          </span>
        )}
      </div>
      {selectedStop && (
        <StopPanel
          stop={selectedStop}
          onClose={() => setSelectedStop(null)}
          onSelectLine={(lineId, variantId) => onSelectLine?.(lineId, variantId)}
        />
      )}

      <div className="absolute right-3 bottom-24 z-[500] flex max-w-[16rem] flex-col items-end gap-2">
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
            "size-9 rounded-md border-border/80 shadow-sm",
            !showAllBuses && "bg-background/95"
          )}
        >
          <Bus
            className={cn(
              "size-4",
              showAllBuses && fleet.status === "loading" && "animate-pulse"
            )}
          />
        </Button>
        <div ref={setCompassHost} />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label="Mostrar mi ubicación"
          disabled={locating}
          onClick={showMyLocation}
          className="size-9 rounded-md border-border/80 bg-background/95 shadow-sm"
        >
          <LocateFixed className={cn("size-4", locating && "animate-pulse")} />
        </Button>
      </div>
    </div>
  );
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
      color: dark ? "#f8fafc" : "#ffffff",
      weight: dark ? 9 : 8,
      opacity: dark ? 0.92 : 0.8,
      lineJoin: "round" as const,
      lineCap: "round" as const,
    }),
    [dark]
  );
  const line = useMemo(
    () => ({
      color: stroke,
      weight: 5,
      opacity: 1,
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

function MapCompass({ host }: { host: HTMLDivElement | null }) {
  const map = useMap();
  const [bearing, setBearing] = useState(0);
  const dragged = useRef(false);

  useEffect(() => {
    if (typeof map.getBearing !== "function") return;
    const publish = () => setBearing(map.getBearing());
    publish();
    map.on("rotate", publish);
    return () => {
      map.off("rotate", publish);
    };
  }, [map]);

  if (!host || typeof map.setBearing !== "function") return null;

  const rotated = Math.abs(bearing) > 1;

  return createPortal(
    <Button
      type="button"
      variant={rotated ? "default" : "outline"}
      size="icon"
      aria-label="Orientar el mapa al norte"
      title="Gira con dos dedos o Mayús + rueda. Arrastra o haz clic para el norte."
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        dragged.current = false;
        const originX = event.clientX;
        const startBearing = map.getBearing();
        const move = (next: PointerEvent) => {
          const delta = next.clientX - originX;
          if (Math.abs(delta) < 4 && !dragged.current) return;
          dragged.current = true;
          map.setBearing(startBearing + delta);
        };
        const stop = () => {
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", stop);
        };
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", stop);
      }}
      onClick={() => {
        if (dragged.current) return;
        map.setBearing(0);
      }}
      className={cn(
        "size-9 rounded-md border-border/80 shadow-sm",
        !rotated && "bg-background/95"
      )}
    >
      <Compass
        className="size-4 origin-center"
        style={{ transform: `rotate(${-bearing}deg)` }}
      />
    </Button>,
    host
  );
}

type WheelZoomMap = LeafletMap & {
  _zooming?: boolean;
  _stop: () => void;
  _move: (
    center: LatLng,
    zoom: number,
    data?: { pinch?: boolean; round?: boolean }
  ) => WheelZoomMap;
  _moveStart: (zoomChanged: boolean, noMoveStart?: boolean) => WheelZoomMap;
  _moveEnd: (zoomChanged: boolean) => WheelZoomMap;
  _limitZoom: (zoom: number) => number;
};

const WHEEL_PX_PER_LEVEL = 70;
const WHEEL_LERP = 0.38;
const WHEEL_IDLE_MS = 80;

function SmoothDesktopZoom() {
  const map = useMap() as WheelZoomMap;

  useEffect(() => {
    const container = map.getContainer();
    let targetZoom = map.getZoom();
    let anchor: LatLng | null = null;
    let raf = 0;
    let idle = 0;
    let active = false;

    const around = (zoom: number) => {
      const currentZoom = map.getZoom();
      const currentCenter = map.getCenter();
      if (!anchor) return currentCenter;
      return map.unproject(
        map
          .project(anchor, zoom)
          .subtract(map.project(anchor, currentZoom))
          .add(map.project(currentCenter, currentZoom)),
        zoom
      );
    };

    const apply = (zoom: number, pinch: boolean) => {
      const nextZoom = map._limitZoom(zoom);
      const center = around(nextZoom);
      map._move(center, nextZoom, pinch ? { pinch: true, round: false } : undefined);
    };

    const tick = () => {
      raf = 0;
      const current = map.getZoom();
      const gap = targetZoom - current;
      if (Math.abs(gap) < 0.004) {
        apply(targetZoom, true);
        return;
      }
      apply(current + gap * WHEEL_LERP, true);
      raf = window.requestAnimationFrame(tick);
    };

    const finish = () => {
      if (raf) window.cancelAnimationFrame(raf);
      raf = 0;
      if (!active) return;
      apply(targetZoom, true);
      map._zooming = false;
      map.fire("zoom");
      map._moveEnd(true);
      active = false;
      anchor = null;
    };

    const onWheel = (event: WheelEvent) => {
      if (event.shiftKey) return;
      DomEvent.stop(event);

      const delta = DomEvent.getWheelDelta(event);
      if (!delta) return;

      anchor = map.mouseEventToLatLng(event);
      if (!active) {
        active = true;
        map._stop();
        map._zooming = true;
        targetZoom = map.getZoom();
        map._moveStart(true, false);
      }

      targetZoom = map._limitZoom(targetZoom + delta / WHEEL_PX_PER_LEVEL);

      if (!raf) raf = window.requestAnimationFrame(tick);
      window.clearTimeout(idle);
      idle = window.setTimeout(finish, WHEEL_IDLE_MS);
    };

    container.addEventListener("wheel", onWheel, { capture: true, passive: false });
    return () => {
      container.removeEventListener("wheel", onWheel, { capture: true });
      window.clearTimeout(idle);
      if (raf) window.cancelAnimationFrame(raf);
      if (active) {
        map._zooming = false;
        active = false;
      }
    };
  }, [map]);

  return null;
}

function MapZoom({ onStopsVisible }: { onStopsVisible: (visible: boolean) => void }) {
  const map = useMap();
  const visible = useRef(false);

  useEffect(() => {
    const publish = () => {
      const zoom = map.getZoom();
      const next = visible.current ? zoom >= STOP_ZOOM - 0.4 : zoom >= STOP_ZOOM;
      if (next === visible.current) return;
      visible.current = next;
      onStopsVisible(next);
    };
    publish();
    map.on("zoomend", publish);
    return () => {
      map.off("zoomend", publish);
    };
  }, [map, onStopsVisible]);

  return null;
}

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
      timer = window.setTimeout(() => {
        if (!start) return;
        const point = map.mouseEventToLatLng(start.event);
        placeAt(point.lat, point.lng);
        clear();
      }, 550);
    };
    const move = (event: PointerEvent) => {
      if (!start) return;
      if (pointers.size > 1 || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 12) {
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
    map.on("rotate", clear);
    return () => {
      clear();
      container.removeEventListener("pointerdown", down);
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerup", up);
      container.removeEventListener("pointercancel", up);
      container.removeEventListener("contextmenu", blockMenu);
      map.off("contextmenu", contextMenu);
      map.off("rotate", clear);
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

function StopLayer({
  variant,
  color,
  selectedCode,
  selectedStopId,
  showAll,
  onSelect,
}: {
  variant: RouteVariant | null;
  color: string;
  selectedCode: string | null;
  selectedStopId: string | null;
  showAll: boolean;
  onSelect: (stop: MapStop) => void;
}) {
  const map = useMap();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const selectedCodeRef = useRef(selectedCode);
  selectedCodeRef.current = selectedCode;
  const selectedStopIdRef = useRef(selectedStopId);
  selectedStopIdRef.current = selectedStopId;
  const colorRef = useRef(color);
  colorRef.current = color;
  const variantRef = useRef(variant);
  variantRef.current = variant;
  const showAllRef = useRef(showAll);
  showAllRef.current = showAll;
  const syncRef = useRef(() => {});

  useEffect(() => {
    const group = layerGroup().addTo(map);
    const markers = new Map<string, { stop: MapStop; marker: LeafletCircleMarker }>();

    const styleFor = (stop: MapStop, endpoint: boolean) => {
      const active = stop.lines.find((item) => item.code === selectedCodeRef.current);
      const chosen = stop.id === selectedStopIdRef.current;
      const tint = active?.color ?? (showAllRef.current ? "#334155" : colorRef.current);
      return {
        radius: chosen || endpoint ? 8 : 5,
        color: tint,
        weight: chosen ? 3 : 2,
        fillColor: chosen || endpoint || active ? tint : "#ffffff",
        fillOpacity: 1,
        bubblingMouseEvents: false as const,
      };
    };

    const sync = () => {
      const wanted = new Map<string, { stop: MapStop; endpoint: boolean }>();
      if (showAllRef.current) {
        const bounds = map.getBounds().pad(0.5);
        for (const stop of MAP_STOPS) {
          if (!bounds.contains([stop.lat, stop.lng])) continue;
          wanted.set(stop.id, { stop, endpoint: false });
        }
      } else {
        const landmarks = variantRef.current?.landmarks ?? [];
        landmarks.forEach((landmark, index) => {
          const match = stopAt(landmark.coordinates.lat, landmark.coordinates.lng);
          const stop =
            match ??
            ({
              id: landmark.id,
              name: landmark.name,
              lat: landmark.coordinates.lat,
              lng: landmark.coordinates.lng,
              lines: [],
            } satisfies MapStop);
          wanted.set(stop.id, {
            stop,
            endpoint: index === 0 || index === landmarks.length - 1,
          });
        });
      }

      for (const [id, entry] of markers) {
        if (wanted.has(id)) continue;
        group.removeLayer(entry.marker);
        markers.delete(id);
      }

      for (const [id, item] of wanted) {
        const existing = markers.get(id);
        if (existing) {
          existing.marker.setStyle(styleFor(item.stop, item.endpoint));
          continue;
        }
        const marker = circleMarker([item.stop.lat, item.stop.lng], styleFor(item.stop, item.endpoint));
        marker.bindTooltip(item.stop.name, { direction: "top", offset: [0, -6] });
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
    const onViewIdle = () => syncRef.current();
    map.on("moveend", onViewIdle);
    map.on("zoomend", onViewIdle);
    return () => {
      map.off("moveend", onViewIdle);
      map.off("zoomend", onViewIdle);
      group.remove();
    };
  }, [map]);

  useEffect(() => {
    syncRef.current();
  }, [variant, color, selectedCode, selectedStopId, showAll]);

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
}: {
  positions: LatLngExpression[];
  cameraToken: string;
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
    map.on("rotate", mark);
    return () => {
      map.off("dragstart", mark);
      map.off("zoomstart", mark);
      map.off("rotate", mark);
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
    userMoved.current = false;
    showPositions(positionsRef.current, true);
  }, [cameraToken, map]);

  useEffect(() => {
    showPositions(positions, false);
  }, [map, positions]);

  return null;
}

function FocusUser({
  location,
  token,
}: {
  location: UserLocation | null;
  token: number;
}) {
  const map = useMap();

  useEffect(() => {
    if (!location || token === 0) return;
    map.flyTo([location.lat, location.lng], Math.max(map.getZoom(), 16), {
      duration: 0.6,
    });
  }, [location, map, token]);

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
