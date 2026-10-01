"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DomEvent, type LatLngBoundsExpression, type LatLngExpression, type LeafletMouseEvent } from "leaflet";
import { divIcon } from "leaflet";
import { LocateFixed } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import { MAP_STOPS, nearestStop, stopAt, type MapStop } from "@/lib/map-stops";
import type { TripPlace } from "@/lib/plan-trip";
import { StopPanel } from "@/components/transit/stop-panel";
import type {
  BusLine,
  Coordinates,
  LiveBus,
  RouteVariant,
  TripMapPath,
  TripMapPin,
} from "@/lib/types";
import { cn } from "@/lib/utils";

const CITY_CENTER: LatLngExpression = [-36.827, -73.05];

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
  pickTarget?: "origin" | "destination" | null;
  onPickPlace?: (place: TripPlace) => void;
  cameraToken?: string;
};

export function RouteMapView({
  line,
  variant,
  buses = [],
  tripPaths = [],
  tripPins = [],
  isTransitioning = false,
  onSelectLine,
  pickTarget = null,
  onPickPlace,
  cameraToken = "city",
}: RouteMapViewProps) {
  const color = line?.color ?? "#1e293b";
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const [selectedStop, setSelectedStop] = useState<MapStop | null>(null);
  const [zoom, setZoom] = useState(12);
  const skipMapClear = useRef(false);
  const selectStop = (stop: MapStop) => {
    skipMapClear.current = true;
    setSelectedStop(stop);
  };
  const chooseStop = (stop: MapStop) => {
    if (pickTarget && onPickPlace) {
      onPickPlace({
        id: `stop:${stop.id}`,
        label: stop.name,
        lat: stop.lat,
        lng: stop.lng,
      });
      return;
    }
    selectStop(stop);
  };
  const handleMapClick = useCallback(
    (event: LeafletMouseEvent) => {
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
    },
    [onPickPlace, pickTarget]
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
        "relative h-full w-full overflow-hidden bg-[#e8e9eb] transition-opacity duration-200 dark:bg-[#0b0d10]",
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
      >
        <ZoomControl position="bottomright" />
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <MapFrame positions={tripFit.length ? tripFit : positions} cameraToken={cameraToken} />
        <MapCursor picking={Boolean(pickTarget)} />
        <MapZoom onZoom={setZoom} />
        <MapBackgroundClick onClick={handleMapClick} />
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
        {tripPaths.length === 0 && positions.length > 1 && (
          <Polyline
            positions={positions}
            pathOptions={{ color, weight: 5, opacity: 0.92 }}
          />
        )}
        {tripPaths.map((path, index) => (
          <Polyline
            key={`${path.color}-${index}`}
            positions={path.points.map((point) => [point.lat, point.lng])}
            pathOptions={{ color: path.color, weight: 5, opacity: 0.92 }}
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
        {zoom < STOP_ZOOM &&
          variant?.landmarks.map((stop, index) => (
            <StopMarker
              key={stop.id}
              name={stop.name}
              coordinates={stop.coordinates}
              color={color}
              endpoint={index === 0 || index === variant.landmarks.length - 1}
              onSelect={() => {
                const match = stopAt(stop.coordinates.lat, stop.coordinates.lng);
                if (match) chooseStop(match);
              }}
            />
          ))}
        {zoom >= STOP_ZOOM && (
          <VisibleStops
            selectedCode={line?.code ?? null}
            selectedStopId={selectedStop?.id ?? null}
            onSelect={chooseStop}
          />
        )}
        {buses.map((bus) => (
          <Marker
            key={bus.plate}
            position={[bus.lat, bus.lng]}
            icon={busMarkerIcon(bus, color)}
            zIndexOffset={900}
          >
            <Popup>
              <span className="text-sm font-medium">
                {line?.code} · {bus.plate}
              </span>
              {line?.operator && (
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {line.operator}
                </span>
              )}
            </Popup>
          </Marker>
        ))}
      </MapContainer>

      <div className="pointer-events-none absolute left-3 top-3 z-[500] rounded-md border border-border/70 bg-background/90 px-2.5 py-1.5 text-[11px] font-medium tracking-wide text-muted-foreground shadow-sm backdrop-blur-sm">
        {line && variant ? (
          <span className="text-foreground">
            {line.code}
            <span className="mx-1.5 text-border">|</span>
            {line.operator}
            <span className="mx-1.5 text-border">|</span>
            {variant.code}
            {buses.length > 0 && (
              <span className="text-muted-foreground">
                <span className="mx-1.5 text-border">|</span>
                {buses.length} {buses.length === 1 ? "micro" : "micros"}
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

function MapZoom({ onZoom }: { onZoom: (zoom: number) => void }) {
  const map = useMap();

  useEffect(() => {
    const publish = () => onZoom(map.getZoom());
    publish();
    map.on("zoomend", publish);
    return () => {
      map.off("zoomend", publish);
    };
  }, [map, onZoom]);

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

function VisibleStops({
  selectedCode,
  selectedStopId,
  onSelect,
}: {
  selectedCode: string | null;
  selectedStopId: string | null;
  onSelect: (stop: MapStop) => void;
}) {
  const map = useMap();
  const [visible, setVisible] = useState<MapStop[]>([]);

  useEffect(() => {
    const publish = () => {
      const bounds = map.getBounds().pad(0.2);
      setVisible(
        MAP_STOPS.filter((stop) => bounds.contains([stop.lat, stop.lng]))
      );
    };
    publish();
    map.on("moveend", publish);
    map.on("zoomend", publish);
    return () => {
      map.off("moveend", publish);
      map.off("zoomend", publish);
    };
  }, [map]);

  return (
    <>
      {visible.map((stop) => {
        const active = stop.lines.find((item) => item.code === selectedCode);
        const chosen = stop.id === selectedStopId;
        return (
          <CircleMarker
            key={stop.id}
            center={[stop.lat, stop.lng]}
            radius={chosen ? 8 : 5}
            pathOptions={{
              color: active?.color ?? "#334155",
              weight: chosen ? 3 : 2,
              fillColor: active ? active.color : "#ffffff",
              fillOpacity: 1,
            }}
            eventHandlers={{
              click: (event: LeafletMouseEvent) => {
                DomEvent.stopPropagation(event);
                onSelect(stop);
              },
            }}
          >
            <Tooltip direction="top" offset={[0, -6]}>
              {stop.name}
            </Tooltip>
          </CircleMarker>
        );
      })}
    </>
  );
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
    return () => {
      map.off("dragstart", mark);
      map.off("zoomstart", mark);
    };
  }, [map]);

  const fitted = useRef("");

  const showPositions = (next: LatLngExpression[], force: boolean) => {
    const signature = frameSignature(next);
    if (!force && (userMoved.current || signature === fitted.current)) return;
    fitted.current = signature;
    programmatic.current = true;
    const release = () => {
      programmatic.current = false;
    };
    map.once("moveend", release);
    window.setTimeout(release, 700);
    if (next.length === 0) {
      map.setView(CITY_CENTER, 12);
      return;
    }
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

function StopMarker({
  name,
  coordinates,
  color,
  endpoint,
  onSelect,
}: {
  name: string;
  coordinates: Coordinates;
  color: string;
  endpoint: boolean;
  onSelect: () => void;
}) {
  return (
    <CircleMarker
      center={[coordinates.lat, coordinates.lng]}
      radius={endpoint ? 8 : 5}
      pathOptions={{
        color,
        weight: 2,
        fillColor: endpoint ? color : "#ffffff",
        fillOpacity: 1,
      }}
      eventHandlers={{
        click: (event: LeafletMouseEvent) => {
          DomEvent.stopPropagation(event);
          onSelect();
        },
      }}
    >
      <Tooltip direction="top" offset={[0, -6]}>
        {name}
      </Tooltip>
    </CircleMarker>
  );
}
