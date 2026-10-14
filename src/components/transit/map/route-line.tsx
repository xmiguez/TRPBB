"use client";

import { memo, useEffect, useId } from "react";
import type { ExpressionSpecification, GeoJSONSource } from "mapbox-gl";
import { STOP_LAYER } from "@/components/transit/map/constants";
import { lngLat, mapHasStyle, readableRouteColor } from "@/components/transit/map/helpers";
import { useMap, useStyleRevision } from "@/components/transit/map/map-context";
import type { Coordinates } from "@/lib/types";

function lineWidth(walk: boolean, satellite: boolean): ExpressionSpecification {
  return [
    "interpolate",
    ["linear"],
    ["zoom"],
    11,
    walk ? 3.25 : satellite ? 4.25 : 4,
    15.5,
    walk ? 4.5 : satellite ? 5.25 : 4.75,
  ];
}

function haloWidth(satellite: boolean): ExpressionSpecification {
  return ["interpolate", ["linear"], ["zoom"], 11, satellite ? 7.5 : 6.25, 15.5, satellite ? 8 : 7];
}

function lineData(positions: Coordinates[]) {
  return {
    type: "Feature" as const,
    properties: {},
    geometry: {
      type: "LineString" as const,
      coordinates: positions.map(lngLat),
    },
  };
}

function RouteLine({
  positions,
  color,
  dark,
  satellite = false,
  walk = false,
}: {
  positions: Coordinates[];
  color: string;
  dark: boolean;
  satellite?: boolean;
  walk?: boolean;
}) {
  const map = useMap();
  const styleRevision = useStyleRevision();
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const sourceId = `trpbb-route-${rawId}`;
  const haloId = `${sourceId}-halo`;
  const lineId = `${sourceId}-line`;
  const stroke = readableRouteColor(color, dark);

  useEffect(() => {
    if (!mapHasStyle(map)) return;
    const beforeId = map.getLayer(STOP_LAYER) ? STOP_LAYER : undefined;
    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
    }
    if (!map.getLayer(haloId)) {
      map.addLayer(
        {
          id: haloId,
          type: "line",
          source: sourceId,
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": "#ffffff",
            "line-width": haloWidth(false),
            "line-opacity": 0.45,
          },
        },
        beforeId
      );
    }
    if (!map.getLayer(lineId)) {
      map.addLayer(
        {
          id: lineId,
          type: "line",
          source: sourceId,
          layout: { "line-join": "round", "line-cap": "round" },
          paint: {
            "line-color": "#1e293b",
            "line-width": lineWidth(false, false),
            "line-opacity": 0.82,
          },
        },
        beforeId
      );
    }
    return () => {
      if (!mapHasStyle(map)) return;
      if (map.getLayer(lineId)) map.removeLayer(lineId);
      if (map.getLayer(haloId)) map.removeLayer(haloId);
      if (map.getSource(sourceId)) map.removeSource(sourceId);
    };
  }, [haloId, lineId, map, sourceId, styleRevision]);

  useEffect(() => {
    if (!mapHasStyle(map)) return;
    const source = map.getSource(sourceId) as GeoJSONSource | undefined;
    if (!source) return;
    source.setData(lineData(positions));
    if (!map.getLayer(haloId) || !map.getLayer(lineId)) return;
    map.setPaintProperty(haloId, "line-color", "#ffffff");
    map.setPaintProperty(haloId, "line-width", haloWidth(satellite));
    map.setPaintProperty(haloId, "line-opacity", satellite ? 0.9 : dark ? 0.22 : 0.45);
    map.setPaintProperty(lineId, "line-color", stroke);
    map.setPaintProperty(lineId, "line-width", lineWidth(walk, satellite));
    map.setPaintProperty(lineId, "line-opacity", walk ? 0.95 : 0.9);
    if (walk) map.setPaintProperty(lineId, "line-dasharray", [0.4, 2]);
    else map.setPaintProperty(lineId, "line-dasharray", undefined);
  }, [dark, haloId, lineId, map, positions, satellite, sourceId, stroke, styleRevision, walk]);

  return null;
}

export const MemoRouteLine = memo(RouteLine);
