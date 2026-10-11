"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Popup, type GeoJSONSource, type MapLayerMouseEvent } from "mapbox-gl";
import { mapHasStyle, readableRouteColor } from "@/components/transit/map/helpers";
import { useMap, useStyleRevision } from "@/components/transit/map/map-context";
import type { PredictedBus } from "@/lib/predict-bus";
import type { LiveBus } from "@/lib/types";
import { useLatest } from "@/lib/use-latest";

const FLEET_SOURCE = "trpbb-fleet";
const FLEET_LAYER = "trpbb-fleet-pill";

function pillId(color: string, label: string) {
  const raw = `${color}|${label}`.replace(/[^a-z0-9]+/gi, "-").toLowerCase();
  return `trpbb-pill-v3-${raw || "bus"}`;
}

/** Whole pill, label included. A stretched icon-text-fit image is dropped on zoom. */
function drawPill(color: string, label: string) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const text = label.slice(0, 12);
  ctx.font = "700 20px ui-sans-serif, system-ui, sans-serif";
  const textWidth = Math.ceil(ctx.measureText(text).width);
  const height = 40;
  const width = Math.ceil(Math.max(72, textWidth + 28));
  canvas.width = width;
  canvas.height = height;
  ctx.font = "700 20px ui-sans-serif, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const radius = height / 2;
  ctx.beginPath();
  ctx.roundRect(1, 1, width - 2, height - 2, radius);
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  const inset = 3;
  ctx.beginPath();
  ctx.roundRect(inset, inset, width - inset * 2, height - inset * 2, radius - inset);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.fillText(text, width / 2, height / 2 + 1);
  return ctx.getImageData(0, 0, width, height);
}

function ensurePills(map: ReturnType<typeof useMap>, pills: { color: string; label: string }[]) {
  for (const pill of pills) {
    const id = pillId(pill.color, pill.label);
    if (map.hasImage(id)) continue;
    const image = drawPill(pill.color, pill.label);
    if (!image) continue;
    map.addImage(id, image, { pixelRatio: 2 });
  }
}

function fleetCollection(buses: PredictedBus[], fallback: string, dark: boolean) {
  return {
    type: "FeatureCollection" as const,
    features: buses.map((bus) => {
      const color = readableRouteColor(bus.color ?? fallback, dark);
      return {
        type: "Feature" as const,
        geometry: { type: "Point" as const, coordinates: [bus.lng, bus.lat] },
        properties: {
          plate: bus.plate,
          label: bus.code ?? bus.plate,
          color,
          icon: pillId(color, bus.code ?? bus.plate),
        },
      };
    }),
  };
}

function raiseFleet(map: ReturnType<typeof useMap>) {
  if (!mapHasStyle(map) || !map.getLayer(FLEET_LAYER)) return;
  map.moveLayer(FLEET_LAYER);
}

function formatAge(seconds: number) {
  if (seconds < 5) return "ahora";
  if (seconds < 90) return `hace ${seconds} s`;
  return `hace ${Math.round(seconds / 60)} min`;
}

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

/** City-wide fleet drawn as one symbol layer, instead of a DOM marker per bus. */
export function FleetSymbolLayer({
  buses,
  color,
  dark,
  picking,
  onOpen,
  onPlanFrom,
}: {
  buses: PredictedBus[];
  color: string;
  dark: boolean;
  picking?: boolean;
  onOpen: (bus: LiveBus) => void;
  onPlanFrom?: (bus: LiveBus) => void;
}) {
  const map = useMap();
  const styleRevision = useStyleRevision();
  const busesRef = useLatest(buses);
  const pickingRef = useLatest(Boolean(picking));
  const onOpenRef = useLatest(onOpen);
  const [popupRoot] = useState(() => document.createElement("div"));
  const popupRef = useRef<Popup | null>(null);
  const [openPlate, setOpenPlate] = useState<string | null>(null);
  const data = useMemo(() => fleetCollection(buses, color, dark), [buses, color, dark]);
  const pillsRef = useRef(new Map<string, { color: string; label: string }>());
  const openBus = openPlate ? (buses.find((bus) => bus.plate === openPlate) ?? null) : null;

  useEffect(() => {
    if (!mapHasStyle(map)) return;

    if (!map.getSource(FLEET_SOURCE)) {
      map.addSource(FLEET_SOURCE, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        promoteId: "plate",
      });
    }
    for (const id of ["trpbb-fleet", "trpbb-fleet-label", "trpbb-fleet-dot", FLEET_LAYER]) {
      if (map.getLayer(id)) map.removeLayer(id);
    }
    map.addLayer({
      id: FLEET_LAYER,
      type: "symbol",
      source: FLEET_SOURCE,
      layout: {
        "icon-image": ["get", "icon"],
        "icon-anchor": "center",
        "icon-allow-overlap": true,
        "icon-ignore-placement": true,
        "icon-pitch-alignment": "viewport",
        "icon-rotation-alignment": "viewport",
      },
    });

    const popup = new Popup({
      closeButton: false,
      offset: 16,
      className: "trpbb-popup",
      maxWidth: "240px",
    }).setDOMContent(popupRoot);
    popupRef.current = popup;
    popup.on("close", () => setOpenPlate(null));

    const onMissing = (event: { id: string }) => {
      const pill = pillsRef.current.get(event.id);
      if (!pill || !mapHasStyle(map) || map.hasImage(event.id)) return;
      const image = drawPill(pill.color, pill.label);
      if (image) map.addImage(event.id, image, { pixelRatio: 2 });
    };

    const onClick = (event: MapLayerMouseEvent) => {
      const feature = event.features?.[0] as { properties?: { plate?: unknown } } | undefined;
      const plate = feature?.properties?.plate;
      if (typeof plate !== "string") return;
      const bus = busesRef.current.find((item) => item.plate === plate);
      if (!bus) return;
      if (pickingRef.current) {
        popup.remove();
        onOpenRef.current(bus);
        return;
      }
      popup.setLngLat(event.lngLat).addTo(map);
      setOpenPlate(plate);
    };
    const canvas = () => (mapHasStyle(map) ? map.getCanvas() : null);
    const onEnter = () => {
      const el = canvas();
      if (el && !pickingRef.current) el.style.cursor = "pointer";
    };
    const onLeave = () => {
      const el = canvas();
      if (el && !pickingRef.current) el.style.cursor = "";
    };

    map.on("styleimagemissing", onMissing);
    map.on("click", FLEET_LAYER, onClick);
    map.on("mouseenter", FLEET_LAYER, onEnter);
    map.on("mouseleave", FLEET_LAYER, onLeave);
    raiseFleet(map);
    const onIdle = () => raiseFleet(map);
    map.once("idle", onIdle);

    return () => {
      map.off("idle", onIdle);
      map.off("styleimagemissing", onMissing);
      map.off("click", FLEET_LAYER, onClick);
      map.off("mouseenter", FLEET_LAYER, onEnter);
      map.off("mouseleave", FLEET_LAYER, onLeave);
      popup.remove();
      popupRef.current = null;
      if (!mapHasStyle(map)) return;
      if (map.getLayer(FLEET_LAYER)) map.removeLayer(FLEET_LAYER);
      if (map.getLayer("trpbb-fleet-dot")) map.removeLayer("trpbb-fleet-dot");
      if (map.getLayer("trpbb-fleet")) map.removeLayer("trpbb-fleet");
      if (map.getLayer("trpbb-fleet-label")) map.removeLayer("trpbb-fleet-label");
      if (map.getSource(FLEET_SOURCE)) map.removeSource(FLEET_SOURCE);
    };
  }, [busesRef, map, onOpenRef, pickingRef, pillsRef, popupRoot, styleRevision]);

  useEffect(() => {
    const apply = () => {
      if (!mapHasStyle(map) || !map.getSource(FLEET_SOURCE)) return;
      const pills = new Map<string, { color: string; label: string }>();
      for (const feature of data.features) {
        const { color, label } = feature.properties;
        if (!color || !label) continue;
        pills.set(pillId(color, label), { color, label });
      }
      pillsRef.current = pills;
      ensurePills(map, [...pills.values()]);
      const source = map.getSource(FLEET_SOURCE) as GeoJSONSource | undefined;
      source?.setData(data);
      raiseFleet(map);
    };
    apply();
    // The zoom that follows the GPS button can drop symbol images. Put the
    // latest positions back when that zoom finishes.
    map.on("zoomend", apply);
    return () => {
      map.off("zoomend", apply);
    };
  }, [data, map, styleRevision]);

  useEffect(() => {
    const popup = popupRef.current;
    if (!openPlate) return;
    if (!openBus) {
      popup?.remove();
      return;
    }
    popup?.setLngLat([openBus.lng, openBus.lat]);
  }, [openBus, openPlate]);

  useEffect(() => {
    if (picking) popupRef.current?.remove();
  }, [picking]);

  if (!openBus || picking) return null;

  return createPortal(
    <div className="flex flex-col gap-1.5 text-left">
      <button type="button" className="block text-left" onClick={() => onOpen(openBus)}>
        <span className="text-sm font-medium">
          {openBus.estimated
            ? `Tren ${openBus.code ?? ""} · salida ${openBus.plate.split("-").at(-1)}`
            : `${openBus.code ?? openBus.plate} · ${openBus.plate}`}
        </span>
        {openBus.operator && (
          <span className="mt-0.5 block text-xs text-muted-foreground">{openBus.operator}</span>
        )}
        <span className="mt-1 block text-xs text-muted-foreground">
          {openBus.estimated ? "Posición estimada por horario, no GPS" : <SeenAgo seenAt={openBus.seenAt} />}
        </span>
        <span className="mt-0.5 block text-xs text-muted-foreground">Ver recorrido</span>
      </button>
      {onPlanFrom && (
        <button
          type="button"
          className="rounded-md bg-foreground px-2 py-1 text-left text-[11px] font-semibold text-background"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onPlanFrom(openBus);
          }}
        >
          Planificar desde {openBus.estimated ? "este tren" : "esta micro"}
        </button>
      )}
    </div>,
    popupRoot
  );
}
