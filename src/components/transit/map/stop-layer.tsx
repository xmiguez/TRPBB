"use client";

import { useEffect, useRef } from "react";
import {
  circleMarker,
  DomEvent,
  layerGroup,
  type CircleMarker as LeafletCircleMarker,
  type LeafletMouseEvent,
} from "leaflet";
import { useMap } from "react-leaflet";
import { MAP_STOPS, OSM_STOPS, stopsForService, type MapStop } from "@/lib/map-stops";
import { BUS_LINES } from "@/lib/routes";
import type { RouteVariant } from "@/lib/types";
import { useCoarsePointer } from "@/components/transit/map/hooks";
import { useLatest } from "@/lib/use-latest";

const CONTEXT_ZOOM = 14;
const ROUTE_STOP_SCALE = 0.8;
const TOUCH_SCALE = 1.4;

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

export function StopLayer({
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
  const onSelectRef = useLatest(onSelect);
  const selectedStopIdRef = useLatest(selectedStopId);
  const colorRef = useLatest(color);
  const variantRef = useLatest(variant);
  const darkRef = useLatest(dark);
  const coarse = useCoarsePointer();
  const coarseRef = useLatest(coarse);
  const syncRef = useRef(() => {});

  useEffect(() => {
    const group = layerGroup().addTo(map);
    const markers = new Map<string, { stop: MapStop; marker: LeafletCircleMarker }>();

    const baseStyle = (kind: "context" | "route" | "endpoint", chosen: boolean, id: string) => {
      const zoom = map.getZoom();
      const close = zoom >= 16;
      const trainTint = TRAIN_TINT.get(id);
      const tint = trainTint ?? colorRef.current;
      if (trainTint && kind === "context" && !chosen) {
        return {
          radius: close ? 5.5 : 4.5,
          color: darkRef.current ? "rgba(10,10,10,0.45)" : "rgba(255,255,255,0.88)",
          weight: 1.25,
          fillColor: tint,
          fillOpacity: 0.95,
          pane: "markerPane",
          bubblingMouseEvents: false as const,
        };
      }
      if (chosen) {
        return {
          radius: close ? 9 : 8,
          color: darkRef.current ? "#fafafa" : "#ffffff",
          weight: 1.5,
          fillColor: tint,
          fillOpacity: 0.98,
          pane: "markerPane",
          bubblingMouseEvents: false as const,
        };
      }
      if (kind === "endpoint") {
        return {
          radius: close ? 8 : 7,
          color: darkRef.current ? "rgba(10,10,10,0.5)" : "rgba(255,255,255,0.9)",
          weight: 1.5,
          fillColor: tint,
          fillOpacity: 0.95,
          pane: "markerPane",
          bubblingMouseEvents: false as const,
        };
      }
      if (kind === "route") {
        return {
          radius: close ? 6.5 : 5.5,
          color: darkRef.current ? "rgba(10,10,10,0.45)" : "rgba(255,255,255,0.88)",
          weight: 1.25,
          fillColor: tint,
          fillOpacity: 0.92,
          pane: "markerPane",
          bubblingMouseEvents: false as const,
        };
      }
      const ink = darkRef.current ? "#d4d4d4" : "#525252";
      return {
        radius: close ? 4.5 : 3.5,
        weight: 0,
        color: ink,
        fillColor: ink,
        fillOpacity: darkRef.current ? 0.28 : 0.32,
        bubblingMouseEvents: false as const,
      };
    };

    const styleFor = (kind: "context" | "route" | "endpoint", chosen: boolean, id: string) => {
      const style = baseStyle(kind, chosen, id);
      const onRoute = !chosen && kind !== "context";
      const scale = (onRoute ? ROUTE_STOP_SCALE : 1) * (coarseRef.current ? TOUCH_SCALE : 1);
      return { ...style, radius: style.radius * scale };
    };

    const sync = () => {
      const zoom = map.getZoom();
      const bounds = map.getBounds().pad(0.12);
      const wanted = new Map<
        string,
        { stop: MapStop; kind: "context" | "route" | "endpoint" }
      >();


      const current = variantRef.current;
      const routeStops = current ? stopsForService(current.id) : [];
      if (current && routeStops.length === 0) routeStops.push(...stationStops(current));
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
        for (const stop of [...MAP_STOPS, ...OSM_STOPS, ...TRAIN_STATIONS]) {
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
        const style = styleFor(item.kind, chosen, id);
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
  }, [map, coarseRef, colorRef, darkRef, onSelectRef, selectedStopIdRef, variantRef]);

  useEffect(() => {
    syncRef.current();
  }, [variant, color, selectedStopId, dark, coarse]);

  return null;
}
