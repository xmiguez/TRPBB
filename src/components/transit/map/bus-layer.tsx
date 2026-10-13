"use client";

import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Marker, Popup } from "mapbox-gl";
import { busMarkerIcon, fleetBusIcon, trainMarkerIcon } from "@/components/transit/map/icons";
import {
  busGlideOrigin,
  createBusGlider,
  refreshVehicleHeadings,
  setVehicleViewBearing,
  startBusGlider,
} from "@/components/transit/map/bus-glide";
import { latLngForVisibleView, lngLatDistance, mapHasStyle, readableRouteColor } from "@/components/transit/map/helpers";
import { trackHtmlMarker, whenZoomSettles } from "@/components/transit/map/html-markers";
import { useViewport } from "@/components/transit/map/hooks";
import { FleetSymbolLayer } from "@/components/transit/map/fleet-layer";
import { useMap } from "@/components/transit/map/map-context";
import { serviceIdOf } from "@/lib/fleet-history";
import type { PredictedBus } from "@/lib/predict-bus";
import { usePredictedBuses } from "@/lib/use-predicted-buses";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";
import { useLatest } from "@/lib/use-latest";

// Below this many buses every marker stays mounted, so none pops in after a pan or zoom.
const CULL_ABOVE = 160;

export function LiveBusLayer({
  buses,
  line,
  variant,
  fleetMode,
  labelWithLine = false,
  color,
  dark,
  focusPlate,
  focusToken = 0,
  trackFocus = false,
  sheetKey = "",
  picking,
  onOpen,
  onPlanFrom,
}: {
  buses: LiveBus[];
  line: BusLine | null;
  variant: RouteVariant | null;
  fleetMode: boolean;
  /** When several lines are on screen (a stop), label markers with the line code. */
  labelWithLine?: boolean;
  color: string;
  dark: boolean;
  focusPlate: string | null;
  /** Bumped when the user picks a line or a bus, so the camera starts over. */
  focusToken?: number;
  /** Keep the chosen bus in the visible center until the user pans. */
  trackFocus?: boolean;
  sheetKey?: string;
  picking?: boolean;
  onOpen: (bus: LiveBus) => void;
  onPlanFrom?: (bus: LiveBus) => void;
}) {
  const map = useMap();
  const zoomingRef = useRef(false);

  useEffect(() => {
    const sync = () => setVehicleViewBearing(map.getBearing());
    sync();
    map.on("rotate", sync);
    return () => {
      map.off("rotate", sync);
    };
  }, [map]);
  const variantDirection = variant?.id.endsWith("-R") ? "R" : variant ? "I" : null;
  const routedBuses = useMemo(() => {
    if (fleetMode || labelWithLine || !variantDirection) return buses;
    return buses.filter(
      (bus) => bus.plate === focusPlate || bus.direction === variantDirection
    );
  }, [buses, fleetMode, focusPlate, labelWithLine, variantDirection]);
  const serviceIds = useMemo(() => {
    if (fleetMode) return [];
    const ids = new Set<string>();
    if (variant) ids.add(variant.id);
    for (const bus of routedBuses) {
      const id = serviceIdOf(bus);
      if (id) ids.add(id);
    }
    return [...ids];
  }, [fleetMode, routedBuses, variant]);
  const profiles = useSpeedProfiles(serviceIds);
  const predictedBuses = usePredictedBuses(routedBuses, line, variant, profiles);
  const view = useViewport(map, zoomingRef);
  const focusedBus = focusPlate
    ? (predictedBuses.find((bus) => bus.plate === focusPlate) ?? null)
    : null;
  const visibleBuses = useMemo(
    () =>
      predictedBuses.length <= CULL_ABOVE
        ? predictedBuses
        : predictedBuses.filter(
            (bus) => bus.plate === focusPlate || view.containsLatLng(bus.lat, bus.lng)
          ),
    [focusPlate, predictedBuses, view]
  );

  if (fleetMode) {
    return (
      <FleetSymbolLayer
        buses={predictedBuses}
        color={color}
        dark={dark}
        picking={picking}
        onOpen={onOpen}
        onPlanFrom={onPlanFrom}
      />
    );
  }

  return (
    <>
      <FocusBus
        plate={focusPlate}
        bus={focusedBus}
        track={trackFocus}
        token={focusToken}
        sheetKey={sheetKey}
      />
      {visibleBuses.map((bus) => (
        <LiveBusMarker
          key={bus.plate}
          bus={bus}
          fleetMode={fleetMode}
          labelWithLine={labelWithLine}
          color={readableRouteColor(bus.color ?? color, dark)}
          lineCode={line?.code}
          lineOperator={line?.operator}
          following={focusPlate === bus.plate}
          picking={picking}
          onOpen={onOpen}
          onPlanFrom={onPlanFrom}
        />
      ))}
    </>
  );
}

const LiveBusMarker = memo(function LiveBusMarker({
  bus,
  fleetMode,
  labelWithLine,
  color,
  lineCode,
  lineOperator,
  following,
  picking,
  onOpen,
  onPlanFrom,
}: {
  bus: PredictedBus;
  fleetMode: boolean;
  labelWithLine: boolean;
  color: string;
  lineCode?: string;
  lineOperator?: string;
  following: boolean;
  picking?: boolean;
  onOpen: (bus: LiveBus) => void;
  onPlanFrom?: (bus: LiveBus) => void;
}) {
  const map = useMap();
  const { plate, code, color: busColor, estimated } = bus;
  const markerRef = useRef<Marker | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const [popupRoot] = useState(() => document.createElement("div"));
  const [open, setOpen] = useState(false);
  const [start] = useState(() => busGlideOrigin(bus));
  const onOpenRef = useLatest(onOpen);
  const busRef = useLatest(bus);
  const pickingRef = useLatest(Boolean(picking));
  useGlide(markerRef, bus);
  const bearing = Math.round((bus.bearing || 0) / 8) * 8;
  const icon = useMemo(() => {
    if (estimated) {
      const departure = plate.split("-").at(-1) ?? "";
      return trainMarkerIcon(`${code ?? ""} · ${departure}`, bearing, color);
    }
    return fleetMode
      ? fleetBusIcon({ plate, code, color: busColor })
      : busMarkerIcon(plate, bearing, color, labelWithLine ? code ?? lineCode : undefined);
  }, [bearing, busColor, code, color, estimated, fleetMode, labelWithLine, lineCode, plate]);

  useEffect(() => {
    const el = document.createElement("div");
    el.className = "live-bus-icon";
    el.style.zIndex = "900";
    el.title = plate;
    el.innerHTML = icon.html;
    const popup = new Popup({
      closeButton: false,
      offset: 22,
      className: "trpbb-popup",
      maxWidth: "240px",
    }).setDOMContent(popupRoot);
    popupRef.current = popup;
    const marker = new Marker({
      element: el,
      anchor: "top-left",
      offset: [-icon.anchorX, -icon.anchorY],
      pitchAlignment: "viewport",
      rotationAlignment: "viewport",
    })
      .setLngLat([start.lng, start.lat])
      .setPopup(pickingRef.current ? null : popup)
      .addTo(map);
    markerRef.current = marker;
    const untrack = trackHtmlMarker(marker);
    const onClick = (event: MouseEvent) => {
      event.stopPropagation();
      if (pickingRef.current) {
        event.preventDefault();
        popup.remove();
        onOpenRef.current(busRef.current);
      }
    };
    el.addEventListener("click", onClick);
    popup.on("open", () => setOpen(true));
    popup.on("close", () => setOpen(false));
    return () => {
      untrack();
      el.removeEventListener("click", onClick);
      marker.remove();
      popup.remove();
      markerRef.current = null;
      popupRef.current = null;
    };
    // Icon anchors can change with fleet mode; offset is updated below.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount once per plate
  }, [map, plate, start.lat, start.lng]);

  useEffect(() => {
    return whenZoomSettles(() => {
      const marker = markerRef.current;
      if (!marker) return;
      marker.getElement().innerHTML = icon.html;
      marker.setOffset([-icon.anchorX, -icon.anchorY]);
      refreshVehicleHeadings();
    });
  }, [icon]);

  useEffect(() => {
    const marker = markerRef.current;
    const popup = popupRef.current;
    if (!marker || !popup) return;
    marker.setPopup(picking ? null : popup);
  }, [picking]);

  return open && popupRoot && !picking
    ? createPortal(
        <div className="flex flex-col gap-1.5 text-left">
          <button type="button" className="block text-left" onClick={() => onOpen(bus)}>
            <span className="text-sm font-medium">
              {estimated
                ? `Tren ${bus.code ?? lineCode} · salida ${plate.split("-").at(-1)}`
                : `${bus.code ?? lineCode} · ${bus.plate}`}
            </span>
            {(bus.operator ?? lineOperator) && (
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {bus.operator ?? lineOperator}
              </span>
            )}
            <span className="mt-1 block text-xs text-muted-foreground">
              {bus.estimated ? "Posición estimada por horario, no GPS" : <SeenAgo seenAt={bus.seenAt} />}
            </span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {following ? `Siguiendo este ${estimated ? "tren" : "micro"}` : "Ver recorrido"}
            </span>
          </button>
          {onPlanFrom && (
            <button
              type="button"
              className="rounded-md bg-foreground px-2 py-1 text-left text-[11px] font-semibold text-background"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onPlanFrom(bus);
              }}
            >
              Planificar desde {estimated ? "este tren" : "esta micro"}
            </button>
          )}
        </div>,
        popupRoot
      )
    : null;
});

// Buses on a known path advance along it at a steady cruise speed (see glideStep), so
// they keep moving between GPS fixes and stay on the route. Others chase the target in
// a straight line. One shared rAF loop drives every marker.
function useGlide(markerRef: RefObject<Marker | null>, bus: PredictedBus) {
  const gliderRef = useRef(createBusGlider(markerRef, bus));

  useEffect(() => {
    gliderRef.current.target = bus;
  }, [bus]);

  useEffect(() => startBusGlider(gliderRef.current), []);
}

const FOLLOW_ZOOM = 15;
const FOLLOW_CATCHUP_M = 12;

function FocusBus({
  plate,
  bus,
  track,
  token,
  sheetKey,
}: {
  plate: string | null;
  bus: LiveBus | null;
  track: boolean;
  token: number;
  sheetKey: string;
}) {
  const map = useMap();
  const seen = useRef("");
  const tracking = useRef(false);
  const programmatic = useRef(false);
  const locked = useRef("");
  const sheet = useRef("");
  const moveGen = useRef(0);

  useEffect(() => {
    const release = (event: { originalEvent?: Event }) => {
      if (!event.originalEvent) return;
      tracking.current = false;
      programmatic.current = false;
      moveGen.current += 1;
    };
    map.on("dragstart", release);
    return () => {
      map.off("dragstart", release);
    };
  }, [map]);

  useEffect(() => {
    if (!plate) {
      seen.current = "";
      tracking.current = false;
      locked.current = "";
      return;
    }
    if (!bus || bus.plate !== plate || !mapHasStyle(map)) return;

    if (!track) {
      if (seen.current === plate) return;
      seen.current = plate;
      const zoom = Math.max(map.getZoom(), FOLLOW_ZOOM);
      const target = latLngForVisibleView(map, bus, zoom);
      map.flyTo({ center: [target.lng, target.lat], zoom, duration: 450 });
      return;
    }

    const key = `${token}:${plate}`;
    const introduced = locked.current !== key;
    if (introduced) tracking.current = true;
    if (!tracking.current) return;
    // A route fit is often still running when follow starts. Stop it, or this
    // frame bails on isMoving and the camera stays on the whole line.
    if (introduced && (map.isMoving() || map.isZooming())) map.stop();
    else if (map.isZooming() || (map.isMoving() && !programmatic.current)) return;

    const sheetChanged = sheet.current !== sheetKey;
    const zoom = introduced ? Math.max(map.getZoom(), FOLLOW_ZOOM) : map.getZoom();
    const target = latLngForVisibleView(map, bus, zoom);
    const here = map.getCenter();
    const distance = lngLatDistance({ lat: here.lat, lng: here.lng }, target);
    if (!introduced && !sheetChanged && distance < FOLLOW_CATCHUP_M) return;
    sheet.current = sheetKey;
    if (introduced) locked.current = key;

    const gen = ++moveGen.current;
    programmatic.current = true;
    const release = () => {
      if (moveGen.current !== gen) return;
      programmatic.current = false;
    };
    map.once("moveend", release);
    window.setTimeout(release, 800);
    const center: [number, number] = [target.lng, target.lat];
    if (introduced || sheetChanged) {
      map.flyTo({ center, zoom, duration: 650 });
      return;
    }
    map.easeTo({ center, duration: 450 });
  }, [bus, map, plate, sheetKey, token, track]);

  return null;
}

function formatAge(seconds: number) {
  if (seconds < 5) return "ahora";
  if (seconds < 90) return `hace ${seconds} s`;
  return `hace ${Math.round(seconds / 60)} min`;
}

// The popup only mounts while open, so this clock ticks only for the bus being read.
function SeenAgo({ seenAt }: { seenAt: string }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const seen = Date.parse(seenAt);
  if (!Number.isFinite(seen)) return null;
  const age = Math.max(0, Math.round((now - seen) / 1000));
  return <>Posición GPS {formatAge(age)}</>;
}
