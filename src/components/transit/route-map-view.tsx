"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { Bus, LocateFixed, Satellite } from "lucide-react";
import { WeatherChip } from "@/components/transit/weather-chip";
import { LiveBusLayer } from "@/components/transit/map/bus-layer";
import { MapCanvas } from "@/components/transit/map/map-canvas";
import { placeFromLatLng, placeFromVehicle, readableRouteColor } from "@/components/transit/map/helpers";
import { setSatelliteMap, useCoarsePointer, useDarkMap, useSatelliteMap } from "@/components/transit/map/hooks";
import { pinIcon } from "@/components/transit/map/icons";
import { HtmlMarker } from "@/components/transit/map/html-marker";
import {
  BindMap,
  BusScale,
  FlyToStop,
  FocusUser,
  MapBackgroundClick,
  MapCursor,
  MapFrame,
  NorthCompass,
  TouchRotate,
} from "@/components/transit/map/map-controls";
import { MemoRouteLine } from "@/components/transit/map/route-line";
import type { UserLocation } from "@/components/transit/map/types";
import { geoWatchOptions, mergeFix } from "@/lib/geolocation";
import { UserLocationLayer } from "@/components/transit/map/user-location-layer";
import { Button } from "@/components/ui/button";
import type { MapStop } from "@/lib/map-stops";
import type { TripPlace } from "@/lib/plan-trip";
import { slicePathBetween } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";
import { busesAroundStop } from "@/lib/stop-eta";
import { StopPanel } from "@/components/transit/stop-panel";
import { useAllLiveBuses } from "@/lib/use-live-buses";
import { useNow } from "@/lib/use-now";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import { useAllScheduledTrains } from "@/lib/use-scheduled-trains";
import { useStopBuses } from "@/lib/use-stop-buses";
import type {
  BusLine,
  Coordinates,
  LiveBus,
  RouteVariant,
  TripMapPath,
  TripMapPin,
} from "@/lib/types";
import { useLatest } from "@/lib/use-latest";
import { cn } from "@/lib/utils";
import { StopLayer } from "@/components/transit/map/stop-layer";

type RouteMapViewProps = {
  line: BusLine | null;
  variant: RouteVariant | null;
  extraServiceIds?: string[];
  showContextStops?: boolean;
  buses?: LiveBus[];
  tripPaths?: TripMapPath[];
  tripPins?: TripMapPin[];
  onSelectLine?: (lineId: string, variantId: string, plate?: string) => void;
  onClearLine?: () => void;
  pickTarget?: "origin" | "destination" | null;
  pickGuard?: number;
  onPickPlace?: (place: TripPlace) => void;
  onPlanFromVehicle?: (place: TripPlace) => void;
  onCancelPick?: () => void;
  cameraToken?: string;
  freezeView?: boolean;
  focusPlate?: string | null;
  busFocusToken?: number;
  /** The route query is failing: buses on screen are the last known positions. */
  liveOffline?: boolean;
  /** Opens a stop's panel and centres the map on it; a new `nonce` repeats the action. */
  stopRequest?: { stop: MapStop; nonce: number } | null;
  /** Changes when the sheet or panel over the map opens or closes, so the route is re-framed. */
  sheetKey?: string;
  /** A stop was tapped on the map. */
  onStopOpen?: () => void;
  /** Latest phone GPS used as the default trip origin. */
  onUserLocation?: (location: UserLocation | null) => void;
};

export function RouteMapView({
  line,
  variant,
  extraServiceIds,
  showContextStops = true,
  buses = [],
  tripPaths = [],
  tripPins = [],
  onSelectLine,
  onClearLine,
  pickTarget = null,
  pickGuard = 0,
  onPickPlace,
  onPlanFromVehicle,
  onCancelPick,
  cameraToken = "city",
  freezeView = false,
  focusPlate = null,
  busFocusToken = 0,
  liveOffline = false,
  stopRequest = null,
  sheetKey = "",
  onStopOpen,
  onUserLocation,
}: RouteMapViewProps) {
  const onUserLocationRef = useLatest(onUserLocation);
  const darkMap = useDarkMap();
  const satellite = useSatelliteMap();
  const color = readableRouteColor(line?.color ?? "#1e293b", darkMap);
  const [showAllBuses, setShowAllBuses] = useState(false);
  const fleet = useAllLiveBuses(showAllBuses);
  const fleetMode =
    showAllBuses &&
    !focusPlate &&
    (fleet.status === "live" || fleet.buses.length > 0);
  const loadingAll =
    showAllBuses && (fleet.status === "loading" || fleet.status === "idle");
  const allTrains = useAllScheduledTrains(showAllBuses);
  const mapBuses = useMemo(() => {
    // A planned trip already names the vehicles that pick the traveler up,
    // including the one at a transfer. A focused plate must not hide that second bus.
    if (tripPaths.length > 0) return buses;
    if (focusPlate) {
      const fromLive = buses.filter((bus) => bus.plate === focusPlate);
      if (fromLive.length > 0) return fromLive;
      return fleet.buses.filter((bus) => bus.plate === focusPlate);
    }
    if (!showAllBuses) return buses;
    const known = new Set<string>();
    const unique = (list: LiveBus[]) =>
      list.filter((bus) => {
        if (known.has(bus.plate)) return false;
        known.add(bus.plate);
        return true;
      });
    const road = fleet.status === "live" || fleet.buses.length > 0 ? fleet.buses : buses;
    return [...unique(road), ...unique(allTrains)];
  }, [allTrains, buses, fleet.buses, fleet.status, focusPlate, showAllBuses, tripPaths.length]);
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [tracking, setTracking] = useState(false);
  const [followUser, setFollowUser] = useState(false);
  const [locating, setLocating] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [focusToken, setFocusToken] = useState(0);
  const userLocationRef = useRef<UserLocation | null>(null);
  const [selectedStop, setSelectedStop] = useState<MapStop | null>(null);
  const parkedStop = useRef<MapStop | null>(null);
  const [resumeNonce, setResumeNonce] = useState(0);
  const lineOpen = Boolean(line);
  const [lineWasOpen, setLineWasOpen] = useState(lineOpen);
  if (lineOpen !== lineWasOpen) {
    setLineWasOpen(lineOpen);
    if (!lineOpen) {
      const parked = parkedStop.current;
      parkedStop.current = null;
      if (parked) {
        setSelectedStop(parked);
        setResumeNonce((nonce) => nonce + 1);
      }
    }
  }
  const stopLines = selectedStop?.lines ?? [];
  const stopLive = useStopBuses(stopLines);
  const stopNow = useNow(selectedStop ? 1_000 : 0);
  const stopProfiles = useSpeedProfiles(stopLines.map((item) => item.serviceId));
  const stopBuses = useMemo(() => {
    if (!variant || buses.length === 0) return stopLive.buses;
    return { ...stopLive.buses, [variant.id]: buses };
  }, [buses, stopLive.buses, variant]);
  const stopFeed = useMemo(
    () => ({ buses: stopBuses, status: stopLive.status }),
    [stopBuses, stopLive.status]
  );
  const stopAround = useMemo(
    () =>
      selectedStop ? busesAroundStop(selectedStop, stopBuses, stopNow, stopProfiles) : [],
    [selectedStop, stopBuses, stopNow, stopProfiles]
  );
  const displayedBuses = useMemo(() => {
    if (selectedStop) return stopAround;
    return mapBuses;
  }, [mapBuses, selectedStop, stopAround]);
  const [handledStopRequest, setHandledStopRequest] = useState(0);
  if (stopRequest && stopRequest.nonce !== handledStopRequest) {
    setHandledStopRequest(stopRequest.nonce);
    parkedStop.current = null;
    setSelectedStop(stopRequest.stop);
  }
  // One camera owner at a time: a bus focus, a stop request or a new route frame
  // takes the camera from GPS following until the user asks for it back.
  // A guided trip's plate changes on its own, so it must not steal an active GPS follow.
  const cameraClaim = `${freezeView ? "" : (focusPlate ?? "")}|${cameraToken}|${stopRequest?.nonce ?? 0}`;
  const [seenClaim, setSeenClaim] = useState(cameraClaim);
  if (cameraClaim !== seenClaim) {
    setSeenClaim(cameraClaim);
    if (followUser) setFollowUser(false);
  }
  const skipMapClear = useRef(false);
  const ignorePickUntil = useRef(0);
  const mapRef = useRef<MapboxMap | null>(null);
  const [readyMap, setReadyMap] = useState<MapboxMap | null>(null);
  const coarsePointer = useCoarsePointer();
  const suppressNextPick = useCallback(() => {
    skipMapClear.current = true;
    ignorePickUntil.current = Date.now() + 600;
  }, []);
  const pickIsBlocked = () => Date.now() < ignorePickUntil.current;
  const followedKey = useRef("");
  const busOnMap = Boolean(focusPlate && mapBuses.some((bus) => bus.plate === focusPlate));
  const followKey = `${busFocusToken}:${focusPlate ?? ""}`;
  if (busOnMap) followedKey.current = followKey;
  // A missed GPS fix must not drop the lock and reframe the whole route.
  const gpsFollow = tracking && followUser;
  const followBus =
    Boolean(focusPlate) &&
    !freezeView &&
    !gpsFollow &&
    (busOnMap || followedKey.current === followKey);

  useEffect(() => {
    if (!pickGuard) return;
    suppressNextPick();
  }, [pickGuard, suppressNextPick]);

  const openBusRoute = useCallback(
    (bus: LiveBus) => {
      if (pickTarget && onPickPlace) {
        suppressNextPick();
        parkedStop.current = null;
        onPickPlace(
          placeFromVehicle(bus, {
            serviceId: variant?.id,
            code: bus.code ?? line?.code,
          })
        );
        return;
      }
      const lineId = bus.lineId ?? line?.id;
      const variantId =
        bus.code && bus.direction ? `${bus.code}-${bus.direction}` : variant?.id;
      if (!lineId || !variantId) return;
      if (selectedStop) parkedStop.current = selectedStop;
      setSelectedStop(null);
      onSelectLine?.(lineId, variantId, bus.plate);
    },
    [
      line?.code,
      line?.id,
      onPickPlace,
      onSelectLine,
      pickTarget,
      selectedStop,
      suppressNextPick,
      variant?.id,
    ]
  );
  const planFromVehicle = useCallback(
    (bus: LiveBus) => {
      suppressNextPick();
      if (selectedStop) parkedStop.current = selectedStop;
      setSelectedStop(null);
      onPlanFromVehicle?.(
        placeFromVehicle(bus, {
          serviceId: bus.code && bus.direction ? `${bus.code}-${bus.direction}` : variant?.id,
          code: bus.code ?? line?.code,
        })
      );
    },
    [line?.code, onPlanFromVehicle, selectedStop, suppressNextPick, variant?.id]
  );

  const cancelPick = useCallback(() => {
    const parked = parkedStop.current;
    parkedStop.current = null;
    if (parked) {
      skipMapClear.current = true;
      setSelectedStop(parked);
      setResumeNonce((nonce) => nonce + 1);
      onStopOpen?.();
    }
    onCancelPick?.();
  }, [onCancelPick, onStopOpen]);

  const chooseStop = useCallback((stop: MapStop) => {
    if (pickIsBlocked()) return;
    if (pickTarget && onPickPlace) {
      parkedStop.current = null;
      onPickPlace(placeFromLatLng(stop.lat, stop.lng, stop));
      return;
    }
    skipMapClear.current = true;
    parkedStop.current = null;
    setSelectedStop(stop);
    onStopOpen?.();
  }, [onPickPlace, onStopOpen, pickTarget]);
  const handleMapClick = useCallback(
    (event: { lat: number; lng: number }) => {
      if (pickIsBlocked() || skipMapClear.current) {
        skipMapClear.current = false;
        return;
      }
      if (pickTarget && onPickPlace) {
        if (coarsePointer) return;
        parkedStop.current = null;
        onPickPlace(placeFromLatLng(event.lat, event.lng));
        return;
      }
      parkedStop.current = null;
      setSelectedStop(null);
      onClearLine?.();
    },
    [coarsePointer, onClearLine, onPickPlace, pickTarget]
  );
  const confirmPickAtCenter = useCallback(() => {
    if (pickIsBlocked()) return;
    const center = mapRef.current?.getCenter();
    if (!center || !onPickPlace) return;
    onPickPlace(placeFromLatLng(center.lat, center.lng));
  }, [onPickPlace]);
  const followed = focusPlate ? (mapBuses.find((bus) => bus.plate === focusPlate) ?? null) : null;
  const positions = useMemo(() => {
    const full = (variant?.path ?? []) as Coordinates[];
    if (!followed || !variant || full.length < 2) return full;
    const shape = pathIndexForService(variant.id);
    if (!shape) return full;
    const ahead = slicePathBetween(shape, followed, full[full.length - 1]);
    return ahead.length > 1 ? ahead : full;
  }, [followed, variant]);
  const tripFit = useMemo(() => {
    const pathPoints = tripPaths.flatMap((path) => path.points);
    const pinPoints = tripPins
      .filter((pin) => Number.isFinite(pin.lat) && Number.isFinite(pin.lng))
      .map((pin) => ({ lat: pin.lat, lng: pin.lng }));
    return [...pathPoints, ...pinPoints].filter(
      (point) => Number.isFinite(point.lat) && Number.isFinite(point.lng)
    );
  }, [tripPaths, tripPins]);
  const tripLines = useMemo(
    () =>
      tripPaths.map((path) => ({
        color: path.color,
        walk: path.walk,
        positions: path.points,
      })),
    [tripPaths]
  );

  const stopTracking = useCallback(() => {
    userLocationRef.current = null;
    setUserLocation(null);
    setLocating(false);
    setFollowUser(false);
    setTracking(false);
  }, []);

  useEffect(() => {
    if (!tracking) return;

    const macintosh = /Macintosh/.test(navigator.userAgent);
    const active = { id: 0 };
    const onPoint = (position: GeolocationPosition) => {
      const next = mergeFix(userLocationRef.current, {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
        accuracy: position.coords.accuracy,
      });
      if (next === userLocationRef.current) {
        setLocating(false);
        return;
      }
      userLocationRef.current = next;
      setUserLocation(next);
      setLocating(false);
    };
    const start = (enableHighAccuracy: boolean) =>
      navigator.geolocation.watchPosition(
        onPoint,
        (error) => {
          if (userLocationRef.current) return;
          if (error.code === error.PERMISSION_DENIED) {
            setLocationError("No se pudo usar tu ubicación. Revisa el permiso del navegador.");
            stopTracking();
            return;
          }
          if (enableHighAccuracy) {
            navigator.geolocation.clearWatch(active.id);
            active.id = start(false);
          }
        },
        geoWatchOptions({
          enableHighAccuracy,
          maximumAge: enableHighAccuracy ? 15_000 : 60_000,
        })
      );

    active.id = start(!macintosh);
    return () => {
      navigator.geolocation.clearWatch(active.id);
    };
  }, [stopTracking, tracking]);

  useEffect(() => {
    onUserLocationRef.current?.(userLocation);
  }, [onUserLocationRef, userLocation]);

  const toggleMyLocation = () => {
    if (!tracking) {
      if (!navigator.geolocation) {
        setLocationError("Este navegador no entrega la ubicación.");
        return;
      }
      setLocationError(null);
      setLocating(true);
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
    stopTracking();
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden"
    >
      <MapCanvas dark={darkMap} satellite={satellite} className="h-full w-full">
        <BusScale />
        <TouchRotate />
        <MapFrame
          positions={tripFit.length ? tripFit : positions}
          cameraToken={cameraToken}
          skipFit={freezeView || followBus}
          holdCamera={followBus}
          paused={tracking && followUser}
          sheetKey={sheetKey}
        />
        <MapCursor picking={Boolean(pickTarget)} />
        <FlyToStop
          request={
            stopRequest ??
            (selectedStop && resumeNonce ? { stop: selectedStop, nonce: resumeNonce } : null)
          }
        />
        <BindMap mapRef={mapRef} onReady={setReadyMap} />
        <MapBackgroundClick onClick={handleMapClick} />
        <FocusUser
          location={userLocation}
          follow={tracking && followUser}
          token={focusToken}
          sheetKey={sheetKey}
          onUserMove={() => setFollowUser(false)}
        />
        <LiveBusLayer
          buses={displayedBuses}
          line={line}
          variant={variant}
          fleetMode={fleetMode}
          labelWithLine={Boolean(selectedStop) || (extraServiceIds?.length ?? 0) > 1}
          color={color}
          dark={darkMap || satellite}
          focusPlate={focusPlate}
          focusToken={busFocusToken}
          trackFocus={Boolean(focusPlate) && !freezeView && !gpsFollow}
          sheetKey={sheetKey}
          picking={Boolean(pickTarget)}
          onOpen={openBusRoute}
          onPlanFrom={onPlanFromVehicle ? planFromVehicle : undefined}
        />
        {tripLines.length === 0 && positions.length > 1 && (
          <MemoRouteLine positions={positions} color={color} dark={darkMap} satellite={satellite} />
        )}
        {tripLines.map((path, index) => (
          <MemoRouteLine
            key={`${path.walk ? "walk" : "ride"}-${path.color}-${index}`}
            positions={path.positions}
            color={path.color}
            dark={darkMap}
            satellite={satellite}
            walk={path.walk}
          />
        ))}
        {tripPins.map((pin) => (
          <HtmlMarker
            key={`${pin.mark}-${pin.label}-${pin.lat}-${pin.lng}`}
            lat={pin.lat}
            lng={pin.lng}
            icon={pinIcon(pin.label, pin.color, pin.mark ?? "chip")}
            zIndex={pin.mark === "letter" ? 820 : 860}
          />
        ))}
        <StopLayer
          variant={variant}
          extraServiceIds={extraServiceIds}
          showContext={showContextStops}
          color={color}
          selectedStopId={selectedStop?.id ?? null}
          onSelect={chooseStop}
          dark={darkMap}
          satellite={satellite}
        />
        <UserLocationLayer location={userLocation} />
      </MapCanvas>

      {pickTarget && (
        <>
          {coarsePointer && (
            <div className="pointer-events-none absolute top-1/2 left-1/2 z-[550] -translate-x-1/2 -translate-y-full">
              <div className="flex flex-col items-center">
                <span
                  className="flex size-7 items-center justify-center rounded-full border-2 border-white text-[12px] font-bold text-white shadow-md"
                  style={{
                    backgroundColor: pickTarget === "origin" ? "#0f766e" : "#9f1239",
                  }}
                >
                  {pickTarget === "origin" ? "A" : "B"}
                </span>
                <span
                  className="h-0 w-0 border-x-[6px] border-x-transparent border-t-[8px]"
                  style={{
                    borderTopColor: pickTarget === "origin" ? "#0f766e" : "#9f1239",
                  }}
                />
              </div>
            </div>
          )}
          <div className="absolute inset-x-3 bottom-[calc(var(--sheet-h,0px)+0.75rem)] z-[550] flex flex-col items-stretch gap-2 md:inset-x-auto md:right-3 md:bottom-3 md:w-[18rem]">
            <div className="rounded-2xl border border-border/50 bg-background/90 px-3 py-3 shadow-sm backdrop-blur-xl">
              <p className="text-sm font-medium">
                {pickTarget === "origin" ? "A · Desde" : "B · Hasta"}
              </p>
              <p className="mt-0.5 text-[12px] leading-snug text-muted-foreground">
                {coarsePointer
                  ? "Mueve el mapa para centrar el punto, o toca un paradero, una micro o un tren."
                  : "Toca el mapa, un paradero, una micro o un tren."}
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
                  onClick={cancelPick}
                >
                  Cancelar
                </Button>
              </div>
            </div>
          </div>
        </>
      )}
      {!selectedStop && !pickTarget && (
        <WeatherChip className="pointer-events-none absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-[max(0.75rem,env(safe-area-inset-right))] z-[500] flex flex-col items-end" />
      )}
      {selectedStop && (
        <StopPanel
          stop={selectedStop}
          live={stopFeed}
          onClose={() => {
            parkedStop.current = null;
            setSelectedStop(null);
          }}
          onSelectLine={(lineId, variantId, plate) => {
            parkedStop.current = selectedStop;
            setSelectedStop(null);
            onSelectLine?.(lineId, variantId, plate);
          }}
        />
      )}

      <div className="absolute right-[max(0.75rem,env(safe-area-inset-right))] bottom-[max(calc(var(--sheet-h,0px)+0.75rem),calc(4.5rem+env(safe-area-inset-bottom)))] z-[500] flex w-max flex-col items-end gap-2 transition-[bottom] duration-200 md:bottom-3 md:gap-1.5">
        <NorthCompass map={readyMap} />
        {locationError && (
          <p className="rounded-md border border-border/70 bg-background/95 px-2.5 py-1.5 text-right text-[11px] leading-snug text-foreground shadow-sm">
            {locationError}
          </p>
        )}
        {(liveOffline || (showAllBuses && fleet.offline)) && fleet.status !== "error" && (
          <p
            role="status"
            className="rounded-md border border-amber-500/40 bg-background/95 px-2.5 py-1.5 text-right text-[11px] leading-snug text-foreground shadow-sm"
          >
            Sin datos en vivo por ahora. Se muestra la última posición conocida.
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
          aria-label={showAllBuses ? "Ocultar micros y trenes" : "Ver todos los buses y trenes"}
          aria-pressed={showAllBuses}
          aria-busy={loadingAll}
          onClick={() => setShowAllBuses((open) => !open)}
          className={cn(
            "relative size-10 rounded-full border-border/40 shadow-none backdrop-blur-xl md:size-8",
            !showAllBuses && "bg-background/70"
          )}
        >
          <span
            aria-hidden
            className={cn(
              "pointer-events-none absolute -inset-0.5 rounded-full border-2 border-transparent border-t-current border-r-current/40 transition-opacity duration-300 motion-reduce:animate-none",
              loadingAll ? "animate-spin opacity-100 delay-150" : "opacity-0"
            )}
          />
          <Bus
            className={cn(
              "size-5 transition-transform duration-300 md:size-4",
              loadingAll && "scale-90 animate-pulse motion-reduce:animate-none"
            )}
          />
        </Button>
        <Button
          type="button"
          variant={satellite ? "default" : "outline"}
          size="icon"
          aria-label={satellite ? "Ver mapa" : "Ver vista satelital"}
          aria-pressed={satellite}
          onClick={() => setSatelliteMap(!satellite)}
          className={cn(
            "size-10 rounded-full border-border/40 shadow-none backdrop-blur-xl md:size-8",
            !satellite && "bg-background/70"
          )}
        >
          <Satellite className="size-5 md:size-4" />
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
            "size-10 rounded-full border-border/40 shadow-none backdrop-blur-xl md:size-8",
            !tracking && "bg-background/70"
          )}
        >
          <LocateFixed className={cn("size-5 md:size-4", locating && "animate-pulse")} />
        </Button>
      </div>
    </div>
  );
}
