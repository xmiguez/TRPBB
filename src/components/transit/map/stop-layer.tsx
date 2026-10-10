"use client";

import { useEffect, useRef } from "react";
import {
  Popup,
  type ExpressionSpecification,
  type GeoJSONSource,
  type MapLayerMouseEvent,
} from "mapbox-gl";
import { STOP_CONTEXT_LAYER, STOP_LAYER, STOP_SOURCE } from "@/components/transit/map/constants";
import { useCoarsePointer } from "@/components/transit/map/hooks";
import { useMap, useStyleRevision } from "@/components/transit/map/map-context";
import { mapHasStyle } from "@/components/transit/map/helpers";
import { MAP_STOPS, OSM_STOPS, stopsForService, type MapStop } from "@/lib/map-stops";
import { BUS_LINES } from "@/lib/routes";
import type { RouteVariant } from "@/lib/types";
import { useLatest } from "@/lib/use-latest";

/** Other paraderos appear from this zoom; selected-route stops stay on at any zoom. */
const CONTEXT_ZOOM = 12.2;
const ROUTE_STOP_SCALE = 0.88;
/** Extra size only once the map is close enough that a stop is a tap target. */
const TOUCH_SCALE = 1.35;

/** Radius stored on each feature is the street-level size. Zoomed-out trips use a fraction of it. */
function stopRadiusPaint(touch: number): ExpressionSpecification {
  return [
    "interpolate",
    ["linear"],
    ["zoom"],
    10.5,
    ["*", ["get", "radius"], 0.62],
    12.2,
    ["*", ["get", "radius"], 0.82],
    14.5,
    ["*", ["get", "radius"], touch > 1 ? 0.95 : 0.9],
    16.2,
    ["*", ["get", "radius"], touch],
  ];
}

function stopStrokePaint(): ExpressionSpecification {
  return [
    "interpolate",
    ["linear"],
    ["zoom"],
    10.5,
    ["*", ["get", "weight"], 0.7],
    14.5,
    ["get", "weight"],
  ];
}

/** Pull a route color toward white so a stop reads as a tint, not a solid dot. */
function wash(color: string, amount: number) {
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return color;
  const value = Number.parseInt(match[1], 16);
  const channel = (part: number) => Math.round(part + (255 - part) * amount);
  return `#${[channel((value >> 16) & 255), channel((value >> 8) & 255), channel(value & 255)]
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Stations of lines outside the bus planner (train): shown on the map, not selectable. */
function stationStops(variant: RouteVariant): MapStop[] {
  return variant.landmarks.map((station) => ({
    id: station.id,
    name: station.name,
    lat: station.coordinates.lat,
    lng: station.coordinates.lng,
    lines: [],
  }));
}

const TRAIN_TINT = new Map<string, string>();
const TRAIN_STATIONS: MapStop[] = BUS_LINES.filter((line) => line.mode === "train").flatMap(
  (line) =>
    stationStops(line.variants[0]).map((stop) => {
      TRAIN_TINT.set(stop.id, line.color);
      return stop;
    })
);

const CITY_STOPS: MapStop[] = (() => {
  const byId = new Map<string, MapStop>();
  for (const stop of MAP_STOPS) byId.set(stop.id, stop);
  for (const stop of OSM_STOPS) {
    if (!byId.has(stop.id)) byId.set(stop.id, stop);
  }
  for (const stop of TRAIN_STATIONS) {
    if (!byId.has(stop.id)) byId.set(stop.id, stop);
  }
  return [...byId.values()];
})();

const CITY_BY_ID = new Map(CITY_STOPS.map((stop) => [stop.id, stop]));
const NO_SERVICE_IDS: string[] = [];

type StopKind = "context" | "route" | "endpoint";

export function StopLayer({
  variant,
  extraServiceIds = NO_SERVICE_IDS,
  showContext = true,
  color,
  selectedStopId,
  onSelect,
  dark,
  satellite = false,
}: {
  variant: RouteVariant | null;
  extraServiceIds?: string[];
  /** City stops that are not part of the trip. Hidden while a route is planned or underway. */
  showContext?: boolean;
  color: string;
  selectedStopId: string | null;
  onSelect: (stop: MapStop) => void;
  dark: boolean;
  satellite?: boolean;
}) {
  const map = useMap();
  const styleRevision = useStyleRevision();
  const onSelectRef = useLatest(onSelect);
  const selectedStopIdRef = useLatest(selectedStopId);
  const colorRef = useLatest(color);
  const variantRef = useLatest(variant);
  const extraServiceIdsRef = useLatest(extraServiceIds);
  const showContextRef = useLatest(showContext);
  const darkRef = useLatest(dark);
  const satelliteRef = useLatest(satellite);
  const coarse = useCoarsePointer();
  const coarseRef = useLatest(coarse);
  const syncRef = useRef(() => {});

  useEffect(() => {
    const tooltip = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 8,
      className: "trpbb-tooltip",
    });

    if (!mapHasStyle(map)) return;

    if (!map.getSource(STOP_SOURCE)) {
      map.addSource(STOP_SOURCE, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        promoteId: "id",
      });
      const layout = { "circle-sort-key": ["get", "rank"] as ExpressionSpecification };
      const paint = {
        "circle-radius": stopRadiusPaint(coarseRef.current ? TOUCH_SCALE : 1),
        "circle-color": ["get", "fill"] as ExpressionSpecification,
        "circle-stroke-width": stopStrokePaint(),
        "circle-stroke-color": ["get", "stroke"] as ExpressionSpecification,
        "circle-opacity": ["get", "fillOpacity"] as ExpressionSpecification,
        "circle-stroke-opacity": 0.7,
      };
      if (!map.getLayer(STOP_CONTEXT_LAYER)) {
        map.addLayer({
          id: STOP_CONTEXT_LAYER,
          type: "circle",
          source: STOP_SOURCE,
          minzoom: CONTEXT_ZOOM,
          filter: ["==", ["get", "kind"], "context"],
          layout,
          paint,
        });
      }
      if (!map.getLayer(STOP_LAYER)) {
        map.addLayer({
          id: STOP_LAYER,
          type: "circle",
          source: STOP_SOURCE,
          filter: ["!=", ["get", "kind"], "context"],
          layout,
          paint,
        });
      }
    }

    const baseStyle = (kind: StopKind, chosen: boolean, id: string) => {
      const trainTint = TRAIN_TINT.get(id);
      const tint = trainTint ?? colorRef.current;
      const onPhoto = satelliteRef.current;
      const night = darkRef.current && !onPhoto;
      if (trainTint && kind === "context" && !chosen) {
        return {
          radius: 4.5,
          stroke: night ? "rgba(10,10,10,0.2)" : "rgba(255,255,255,0.4)",
          weight: 0.75,
          fill: wash(tint, 0.72),
          fillOpacity: 0.4,
        };
      }
      if (chosen) {
        return {
          radius: 8,
          stroke: night ? "#fafafa" : "#ffffff",
          weight: 1.4,
          fill: wash(tint, 0.22),
          fillOpacity: 0.88,
        };
      }
      if (kind === "endpoint") {
        return {
          radius: 6.5,
          stroke: night ? "rgba(10,10,10,0.28)" : "rgba(255,255,255,0.6)",
          weight: 1.15,
          fill: wash(tint, 0.48),
          fillOpacity: 0.62,
        };
      }
      if (kind === "route") {
        return {
          radius: 5,
          stroke: night ? "rgba(10,10,10,0.25)" : "rgba(255,255,255,0.55)",
          weight: 0.9,
          fill: wash(tint, 0.62),
          fillOpacity: 0.55,
        };
      }
      if (onPhoto) {
        return {
          radius: 3.75,
          weight: 0.6,
          stroke: "rgba(0,0,0,0.28)",
          fill: "#ffffff",
          fillOpacity: 0.42,
        };
      }
      if (night) {
        return {
          radius: 3.5,
          weight: 0.5,
          stroke: "rgba(10,10,10,0.18)",
          fill: "#a3a3a3",
          fillOpacity: 0.26,
        };
      }
      return {
        radius: 3.5,
        weight: 0.55,
        stroke: "rgba(255,255,255,0.4)",
        fill: "#a1a1aa",
        fillOpacity: 0.3,
      };
    };

    const styleFor = (kind: StopKind, chosen: boolean, id: string) => {
      const style = baseStyle(kind, chosen, id);
      const onRoute = !chosen && kind !== "context";
      const scale = onRoute ? ROUTE_STOP_SCALE : 1;
      return { ...style, radius: style.radius * scale };
    };

    const applyPaint = () => {
      const touch = coarseRef.current ? TOUCH_SCALE : 1;
      const radius = stopRadiusPaint(touch);
      const stroke = stopStrokePaint();
      for (const layer of [STOP_CONTEXT_LAYER, STOP_LAYER]) {
        if (!map.getLayer(layer)) continue;
        map.setPaintProperty(layer, "circle-radius", radius);
        map.setPaintProperty(layer, "circle-stroke-width", stroke);
      }
    };

    const routeStopIds = (serviceId: string) => {
      const fromService = stopsForService(serviceId);
      if (fromService.length > 0) return fromService;
      const current = variantRef.current;
      if (current && current.id === serviceId) return stationStops(current);
      return [];
    };

    const sync = () => {
      const current = variantRef.current;
      const selectedId = selectedStopIdRef.current;
      const primary = current ? routeStopIds(current.id) : [];
      const onRoute = new Set(primary.map((stop) => stop.id));
      const firstId = primary[0]?.id;
      const lastId = primary[primary.length - 1]?.id;
      for (const serviceId of extraServiceIdsRef.current) {
        if (current && serviceId === current.id) continue;
        for (const stop of routeStopIds(serviceId)) onRoute.add(stop.id);
      }

      const features = CITY_STOPS.flatMap((stop) => {
        const chosen = stop.id === selectedId;
        const kind: StopKind =
          stop.id === firstId || stop.id === lastId
            ? "endpoint"
            : onRoute.has(stop.id)
              ? "route"
              : "context";
        if (kind === "context" && !showContextRef.current) return [];
        const style = styleFor(kind, chosen, stop.id);
        const rank = chosen ? 3 : kind === "endpoint" ? 2 : kind === "route" ? 1 : 0;
        return {
          type: "Feature" as const,
          id: stop.id,
          geometry: { type: "Point" as const, coordinates: [stop.lng, stop.lat] },
          properties: {
            id: stop.id,
            name: stop.name,
            kind,
            chosen,
            rank,
            radius: style.radius,
            fill: style.fill,
            stroke: style.stroke,
            weight: style.weight,
            fillOpacity: style.fillOpacity,
          },
        };
      });
      (map.getSource(STOP_SOURCE) as GeoJSONSource | undefined)?.setData({
        type: "FeatureCollection",
        features,
      });
    };

    const featureProps = (event: MapLayerMouseEvent) =>
      (event.features?.[0] as { properties?: { id?: string; name?: string } } | undefined)
        ?.properties;

    const onClick = (event: MapLayerMouseEvent) => {
      const id = featureProps(event)?.id;
      const stop = id ? CITY_BY_ID.get(id) : undefined;
      if (!stop) return;
      onSelectRef.current(stop);
    };
    const onEnter = (event: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = "pointer";
      const name = featureProps(event)?.name;
      if (!name || !event.lngLat) return;
      tooltip.setLngLat(event.lngLat).setText(name).addTo(map);
    };
    const onMove = (event: MapLayerMouseEvent) => {
      if (event.lngLat) tooltip.setLngLat(event.lngLat);
    };
    const onLeave = () => {
      map.getCanvas().style.cursor = "";
      tooltip.remove();
    };

    syncRef.current = sync;
    applyPaint();
    sync();
    for (const layer of [STOP_CONTEXT_LAYER, STOP_LAYER]) {
      map.on("click", layer, onClick);
      map.on("mouseenter", layer, onEnter);
      map.on("mousemove", layer, onMove);
      map.on("mouseleave", layer, onLeave);
    }
    return () => {
      for (const layer of [STOP_CONTEXT_LAYER, STOP_LAYER]) {
        map.off("click", layer, onClick);
        map.off("mouseenter", layer, onEnter);
        map.off("mousemove", layer, onMove);
        map.off("mouseleave", layer, onLeave);
      }
      tooltip.remove();
      if (!mapHasStyle(map)) return;
      if (map.getLayer(STOP_LAYER)) map.removeLayer(STOP_LAYER);
      if (map.getLayer(STOP_CONTEXT_LAYER)) map.removeLayer(STOP_CONTEXT_LAYER);
      if (map.getSource(STOP_SOURCE)) map.removeSource(STOP_SOURCE);
    };
  }, [
    map,
    styleRevision,
    coarseRef,
    colorRef,
    darkRef,
    extraServiceIdsRef,
    showContextRef,
    onSelectRef,
    satelliteRef,
    selectedStopIdRef,
    variantRef,
  ]);

  const extraKey = extraServiceIds.join("\0");
  useEffect(() => {
    const radius = stopRadiusPaint(coarse ? TOUCH_SCALE : 1);
    for (const layer of [STOP_CONTEXT_LAYER, STOP_LAYER]) {
      if (mapHasStyle(map) && map.getLayer(layer)) {
        map.setPaintProperty(layer, "circle-radius", radius);
      }
    }
    syncRef.current();
  }, [variant, extraKey, showContext, color, selectedStopId, dark, satellite, coarse, map]);

  return null;
}
