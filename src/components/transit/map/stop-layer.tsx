"use client";

import { useEffect, useRef } from "react";
import { Popup, type GeoJSONSource, type MapLayerMouseEvent } from "mapbox-gl";
import { STOP_LAYER, STOP_SOURCE } from "@/components/transit/map/constants";
import { useCoarsePointer } from "@/components/transit/map/hooks";
import { useMap, useStyleRevision } from "@/components/transit/map/map-context";
import { mapHasStyle } from "@/components/transit/map/helpers";
import { stopsForService, stopsInBounds, type MapStop } from "@/lib/map-stops";
import { BUS_LINES } from "@/lib/routes";
import type { RouteVariant } from "@/lib/types";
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

type StopKind = "context" | "route" | "endpoint";

export function StopLayer({
  variant,
  color,
  selectedStopId,
  onSelect,
  dark,
  satellite = false,
}: {
  variant: RouteVariant | null;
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
  const darkRef = useLatest(dark);
  const satelliteRef = useLatest(satellite);
  const coarse = useCoarsePointer();
  const coarseRef = useLatest(coarse);
  const stopsById = useRef(new Map<string, MapStop>());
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
      map.addLayer({
        id: STOP_LAYER,
        type: "circle",
        source: STOP_SOURCE,
        paint: {
          "circle-radius": ["get", "radius"],
          "circle-color": ["get", "fill"],
          "circle-stroke-width": ["get", "weight"],
          "circle-stroke-color": ["get", "stroke"],
          "circle-opacity": ["get", "fillOpacity"],
          "circle-stroke-opacity": 1,
        },
      });
    }

    const baseStyle = (kind: StopKind, chosen: boolean, id: string) => {
      const zoom = map.getZoom();
      const close = zoom >= 16;
      const trainTint = TRAIN_TINT.get(id);
      const tint = trainTint ?? colorRef.current;
      const onPhoto = satelliteRef.current;
      const night = darkRef.current && !onPhoto;
      if (trainTint && kind === "context" && !chosen) {
        return {
          radius: close ? 5.5 : 4.5,
          stroke: night ? "rgba(10,10,10,0.45)" : "rgba(255,255,255,0.88)",
          weight: 1.25,
          fill: tint,
          fillOpacity: 0.95,
        };
      }
      if (chosen) {
        return {
          radius: close ? 9 : 8,
          stroke: night ? "#fafafa" : "#ffffff",
          weight: 1.5,
          fill: tint,
          fillOpacity: 0.98,
        };
      }
      if (kind === "endpoint") {
        return {
          radius: close ? 8 : 7,
          stroke: night ? "rgba(10,10,10,0.5)" : "rgba(255,255,255,0.9)",
          weight: 1.5,
          fill: tint,
          fillOpacity: 0.95,
        };
      }
      if (kind === "route") {
        return {
          radius: close ? 6.5 : 5.5,
          stroke: night ? "rgba(10,10,10,0.45)" : "rgba(255,255,255,0.88)",
          weight: 1.25,
          fill: tint,
          fillOpacity: 0.92,
        };
      }
      if (satelliteRef.current) {
        return {
          radius: close ? 4.5 : 3.5,
          weight: 1,
          stroke: "rgba(0,0,0,0.55)",
          fill: "#ffffff",
          fillOpacity: 0.92,
        };
      }
      const ink = darkRef.current ? "#d4d4d4" : "#525252";
      return {
        radius: close ? 4.5 : 3.5,
        weight: 0,
        stroke: ink,
        fill: ink,
        fillOpacity: darkRef.current ? 0.28 : 0.32,
      };
    };

    const styleFor = (kind: StopKind, chosen: boolean, id: string) => {
      const style = baseStyle(kind, chosen, id);
      const onRoute = !chosen && kind !== "context";
      const scale = (onRoute ? ROUTE_STOP_SCALE : 1) * (coarseRef.current ? TOUCH_SCALE : 1);
      return { ...style, radius: style.radius * scale };
    };

    const sync = () => {
      const zoom = map.getZoom();
      const bounds = map.getBounds();
      if (!bounds) return;
      const padLat = (bounds.getNorth() - bounds.getSouth()) * 0.12;
      const padLng = (bounds.getEast() - bounds.getWest()) * 0.12;
      const west = bounds.getWest() - padLng;
      const south = bounds.getSouth() - padLat;
      const east = bounds.getEast() + padLng;
      const north = bounds.getNorth() + padLat;
      const inView = (stop: MapStop) =>
        stop.lat >= south && stop.lat <= north && stop.lng >= west && stop.lng <= east;

      const wanted = new Map<string, { stop: MapStop; kind: StopKind }>();
      const current = variantRef.current;
      const routeStops = current ? stopsForService(current.id) : [];
      if (current && routeStops.length === 0) routeStops.push(...stationStops(current));
      if (routeStops.length > 0) {
        routeStops.forEach((stop, index) => {
          if (!inView(stop)) return;
          wanted.set(stop.id, {
            stop,
            kind: index === 0 || index === routeStops.length - 1 ? "endpoint" : "route",
          });
        });
      }

      if (zoom >= CONTEXT_ZOOM) {
        for (const stop of stopsInBounds(south, west, north, east)) {
          if (wanted.has(stop.id)) continue;
          wanted.set(stop.id, { stop, kind: "context" });
        }
        for (const stop of TRAIN_STATIONS) {
          if (wanted.has(stop.id) || !inView(stop)) continue;
          wanted.set(stop.id, { stop, kind: "context" });
        }
      }

      stopsById.current = new Map([...wanted].map(([id, item]) => [id, item.stop]));
      const features = [...wanted].map(([id, item]) => {
        const chosen = id === selectedStopIdRef.current;
        const style = styleFor(item.kind, chosen, id);
        return {
          type: "Feature" as const,
          id,
          geometry: { type: "Point" as const, coordinates: [item.stop.lng, item.stop.lat] },
          properties: {
            id,
            name: item.stop.name,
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
      const stop = id ? stopsById.current.get(id) : undefined;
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
    sync();
    map.on("moveend", sync);
    map.on("zoomend", sync);
    map.on("click", STOP_LAYER, onClick);
    map.on("mouseenter", STOP_LAYER, onEnter);
    map.on("mousemove", STOP_LAYER, onMove);
    map.on("mouseleave", STOP_LAYER, onLeave);
    return () => {
      map.off("moveend", sync);
      map.off("zoomend", sync);
      map.off("click", STOP_LAYER, onClick);
      map.off("mouseenter", STOP_LAYER, onEnter);
      map.off("mousemove", STOP_LAYER, onMove);
      map.off("mouseleave", STOP_LAYER, onLeave);
      tooltip.remove();
      if (!mapHasStyle(map)) return;
      if (map.getLayer(STOP_LAYER)) map.removeLayer(STOP_LAYER);
      if (map.getSource(STOP_SOURCE)) map.removeSource(STOP_SOURCE);
    };
  }, [map, styleRevision, coarseRef, colorRef, darkRef, onSelectRef, satelliteRef, selectedStopIdRef, variantRef]);

  useEffect(() => {
    syncRef.current();
  }, [variant, color, selectedStopId, dark, satellite, coarse]);

  return null;
}
