"use client";

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Marker, Popup, useMap } from "react-leaflet";
import { busMarkerIcon, fleetBusIcon } from "@/components/transit/map/icons";
import { readableRouteColor } from "@/components/transit/map/helpers";
import { useViewport } from "@/components/transit/map/hooks";
import { usePredictedBuses } from "@/lib/use-predicted-buses";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";

export function LiveBusLayer({
  buses,
  line,
  variant,
  fleetMode,
  color,
  dark,
  focusPlate,
  onOpen,
}: {
  buses: LiveBus[];
  line: BusLine | null;
  variant: RouteVariant | null;
  fleetMode: boolean;
  color: string;
  dark: boolean;
  focusPlate: string | null;
  onOpen: (bus: LiveBus) => void;
}) {
  const map = useMap();
  const zoomingRef = useRef(false);
  const predictedBuses = usePredictedBuses(buses, line, variant, zoomingRef);
  const view = useViewport(map, zoomingRef);
  const focusedBus = focusPlate
    ? (predictedBuses.find((bus) => bus.plate === focusPlate) ?? null)
    : null;
  const visibleBuses = useMemo(
    () =>
      predictedBuses.filter(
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
          onOpen={onOpen}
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
  onOpen,
}: {
  bus: LiveBus;
  fleetMode: boolean;
  color: string;
  lineCode?: string;
  lineOperator?: string;
  following: boolean;
  onOpen: (bus: LiveBus) => void;
}) {
  const { plate, code, color: busColor } = bus;
  const bearing = Math.round((bus.bearing || 0) / 8) * 8;
  const icon = useMemo(
    () =>
      fleetMode
        ? fleetBusIcon({ plate, code, color: busColor })
        : busMarkerIcon(plate, bearing, color),
    [bearing, busColor, code, color, fleetMode, plate]
  );

  return (
    <Marker
      position={[bus.lat, bus.lng]}
      icon={icon}
      zIndexOffset={900}
      alt={`Micro ${code ?? lineCode ?? ""} patente ${plate}`.replace("  ", " ")}
      title={plate}
    >
      <Popup>
        <button type="button" className="block text-left" onClick={() => onOpen(bus)}>
          <span className="text-sm font-medium">
            {bus.code ?? lineCode} · {bus.plate}
          </span>
          {(bus.operator ?? lineOperator) && (
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {bus.operator ?? lineOperator}
            </span>
          )}
          <span className="mt-1 block text-xs text-muted-foreground">
            <SeenAgo seenAt={bus.seenAt} />
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {following ? "Siguiendo esta micro" : "Ver recorrido"}
          </span>
        </button>
      </Popup>
    </Marker>
  );
});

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
