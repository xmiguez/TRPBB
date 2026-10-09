"use client";

import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { DomEvent, type Marker as LeafletMarker } from "leaflet";
import { Marker, Popup, useMap } from "react-leaflet";
import { busMarkerIcon, fleetBusIcon, trainMarkerIcon } from "@/components/transit/map/icons";
import { latLngForVisibleView, readableRouteColor } from "@/components/transit/map/helpers";
import { useViewport } from "@/components/transit/map/hooks";
import { serviceIdOf } from "@/lib/fleet-history";
import { glideStep, locateOnPath, pointAlongPath, type PathIndex, type PredictedBus } from "@/lib/predict-bus";
import { usePredictedBuses } from "@/lib/use-predicted-buses";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";

// Below this many buses every marker stays mounted, so none pops in after a pan or zoom.
const CULL_ABOVE = 160;

export function LiveBusLayer({
  buses,
  line,
  variant,
  fleetMode,
  color,
  dark,
  focusPlate,
  picking,
  onOpen,
  onPlanFrom,
}: {
  buses: LiveBus[];
  line: BusLine | null;
  variant: RouteVariant | null;
  fleetMode: boolean;
  color: string;
  dark: boolean;
  focusPlate: string | null;
  picking?: boolean;
  onOpen: (bus: LiveBus) => void;
  onPlanFrom?: (bus: LiveBus) => void;
}) {
  const map = useMap();
  const zoomingRef = useRef(false);
  const serviceIds = useMemo(() => {
    if (variant) return [variant.id];
    return [...new Set(buses.flatMap((bus) => {
      const id = serviceIdOf(bus);
      return id ? [id] : [];
    }))];
  }, [buses, variant]);
  const profiles = useSpeedProfiles(serviceIds);
  const predictedBuses = usePredictedBuses(buses, line, variant, profiles);
  const view = useViewport(map, zoomingRef);
  const focusedBus = focusPlate
    ? (predictedBuses.find((bus) => bus.plate === focusPlate) ?? null)
    : null;
  const visibleBuses = useMemo(
    () =>
      predictedBuses.length <= CULL_ABOVE
        ? predictedBuses
        : predictedBuses.filter(
            (bus) => bus.plate === focusPlate || view.contains([bus.lat, bus.lng])
          ),
    [focusPlate, predictedBuses, view]
  );

  return (
    <>
      <FocusBus plate={focusPlate} bus={focusedBus} />
      {visibleBuses.map((bus) => (
        <LiveBusMarker
          key={bus.plate}
          bus={bus}
          fleetMode={fleetMode}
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
  color: string;
  lineCode?: string;
  lineOperator?: string;
  following: boolean;
  picking?: boolean;
  onOpen: (bus: LiveBus) => void;
  onPlanFrom?: (bus: LiveBus) => void;
}) {
  const { plate, code, color: busColor, estimated } = bus;
  const markerRef = useRef<LeafletMarker>(null);
  const [start] = useState<[number, number]>(() => [bus.lat, bus.lng]);
  useGlide(markerRef, bus);
  const bearing = Math.round((bus.bearing || 0) / 8) * 8;
  const icon = useMemo(() => {
    if (estimated) {
      const departure = plate.split("-").at(-1) ?? "";
      return trainMarkerIcon(`${code ?? ""} · ${departure}`, bearing, color);
    }
    return fleetMode
      ? fleetBusIcon({ plate, code, color: busColor })
      : busMarkerIcon(plate, bearing, color);
  }, [bearing, busColor, code, color, estimated, fleetMode, plate]);

  return (
    <Marker
      ref={markerRef}
      position={start}
      icon={icon}
      zIndexOffset={900}
      alt={
        estimated
          ? `Tren ${code ?? lineCode ?? ""}`.trim()
          : `Micro ${code ?? lineCode ?? ""} patente ${plate}`.replace("  ", " ")
      }
      title={plate}
      eventHandlers={
        picking
          ? {
              click: (event) => {
                DomEvent.stop(event);
                onOpen(bus);
              },
            }
          : undefined
      }
    >
      {!picking && (
        <Popup>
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
                className="text-left text-xs font-medium text-foreground/80 underline underline-offset-2"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onPlanFrom(bus);
                }}
              >
                Planificar desde {estimated ? "este tren" : "esta micro"}
              </button>
            )}
          </div>
        </Popup>
      )}
    </Marker>
  );
});

const GLIDE_TAU_S = 3;
const GLIDE_MAX_SPEED = 14;
const GLIDE_SNAP_M = 600;
const GLIDE_REST_M = 0.4;
const GLIDE_HOLD_M = 60;
const HEADING_LOOKAHEAD_M = 10;
const HEADING_EASE = 6;
const METERS_PER_DEG_LAT = 110_540;
const METERS_PER_DEG_LNG = 111_320;

// Buses on a known path advance along it at a steady cruise speed (see glideStep), so
// they keep moving between GPS fixes and stay on the route. Others chase the target in
// a straight line.
function useGlide(markerRef: RefObject<LeafletMarker | null>, bus: PredictedBus) {
  const target = useRef(bus);
  const shown = useRef({ lat: bus.lat, lng: bus.lng });
  const along = useRef<{ path: PathIndex; value: number; speed: number } | null>(null);
  const turn = useRef<{ value: number; applied: number; el: HTMLElement | null }>({
    value: bus.bearing || 0,
    applied: Number.NaN,
    el: null,
  });

  useEffect(() => {
    target.current = bus;
  }, [bus]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();

    const step = (time: number) => {
      frame = window.requestAnimationFrame(step);
      const dt = Math.min((time - last) / 1000, 0.25);
      last = time;
      const marker = markerRef.current;
      if (!marker || dt <= 0) return;

      const goal = target.current;
      const glide = goal.glide;

      if (glide) {
        if (along.current?.path !== glide.path) {
          const located = locateOnPath(glide.path, shown.current);
          along.current = {
            path: glide.path,
            value: located.dist <= GLIDE_SNAP_M ? located.along : glide.along,
            speed: glide.speed,
          };
        }
        const stepped = glideStep(
          along.current.value,
          along.current.speed,
          glide.along,
          glide.speed,
          dt
        );
        along.current.value = stepped.along;
        along.current.speed = stepped.speed;
        const { point } = pointAlongPath(glide.path, stepped.along);
        const ahead = pointAlongPath(glide.path, stepped.along + HEADING_LOOKAHEAD_M).heading;
        const current = turn.current;
        const diff = ((((ahead - current.value) % 360) + 540) % 360) - 180;
        const value = current.value + diff * (1 - Math.exp(-dt * HEADING_EASE));
        const rotor = marker.getElement()?.querySelector<HTMLElement>("[data-rot]") ?? null;
        if (rotor && (rotor !== current.el || Math.abs(value - current.applied) > 0.5)) {
          rotor.style.transform = `rotate(${value}deg)`;
          current.applied = value;
        }
        current.value = value;
        current.el = rotor;
        const moved =
          Math.abs(point.lat - shown.current.lat) > 1e-7 ||
          Math.abs(point.lng - shown.current.lng) > 1e-7;
        if (!moved) return;
        shown.current = point;
        marker.setLatLng([point.lat, point.lng]);
        return;
      }

      along.current = null;
      const from = shown.current;
      const mx = METERS_PER_DEG_LNG * Math.cos((from.lat * Math.PI) / 180);
      const dx = (goal.lng - from.lng) * mx;
      const dy = (goal.lat - from.lat) * METERS_PER_DEG_LAT;
      const dist = Math.hypot(dx, dy);
      if (dist < 0.01) return;

      const heading = (goal.bearing * Math.PI) / 180;
      const forward = dx * Math.sin(heading) + dy * Math.cos(heading);
      if (forward < 0 && dist < GLIDE_HOLD_M) return;

      if (dist > GLIDE_SNAP_M || dist < GLIDE_REST_M) {
        shown.current = { lat: goal.lat, lng: goal.lng };
      } else {
        const speed = Math.min(GLIDE_MAX_SPEED, dist / GLIDE_TAU_S);
        const k = Math.min(dist, speed * dt) / dist;
        shown.current = {
          lat: from.lat + (dy * k) / METERS_PER_DEG_LAT,
          lng: from.lng + (dx * k) / mx,
        };
      }
      marker.setLatLng([shown.current.lat, shown.current.lng]);
    };

    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [markerRef]);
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
    const zoom = Math.max(map.getZoom(), 15);
    map.flyTo(latLngForVisibleView(map, [bus.lat, bus.lng], zoom), zoom, { duration: 0.45 });
  }, [bus, map, plate]);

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
