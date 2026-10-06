"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  circle,
  circleMarker,
  svg,
  type Circle as LeafletCircle,
  type CircleMarker as LeafletCircleMarker,
  type Renderer,
} from "leaflet";
import { useMap } from "react-leaflet";
import { mapZooming } from "@/components/transit/map/helpers";
import type { UserLocation } from "@/components/transit/map/types";

/** Above Leaflet's markerPane (600) so buses and stops never cover the blue dot. */
const USER_LOCATION_PANE = "userLocationPane";

function ensureUserLocationRenderer(map: ReturnType<typeof useMap>, existing: Renderer | null) {
  if (!map.getPane(USER_LOCATION_PANE)) {
    const pane = map.createPane(USER_LOCATION_PANE);
    pane.style.zIndex = "640";
  }
  return existing ?? svg({ pane: USER_LOCATION_PANE });
}

export function UserLocationLayer({ location }: { location: UserLocation | null }) {
  const map = useMap();
  const accuracyRef = useRef<LeafletCircle | null>(null);
  const dotRef = useRef<LeafletCircleMarker | null>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const pendingRef = useRef<UserLocation | null>(null);
  const zoomingRef = useRef(false);

  const apply = useCallback(
    (next: UserLocation) => {
      const latlng: [number, number] = [next.lat, next.lng];
      const radius = Math.min(Math.max(next.accuracy, 12), 300);
      const renderer = ensureUserLocationRenderer(map, rendererRef.current);
      rendererRef.current = renderer;
      if (!accuracyRef.current || !dotRef.current) {
        accuracyRef.current = circle(latlng, {
          radius,
          color: "#2563eb",
          weight: 0.75,
          opacity: 0.5,
          fillColor: "#2563eb",
          fillOpacity: 0.08,
          interactive: false,
        }).addTo(map);
        dotRef.current = circleMarker(latlng, {
          radius: 5.5,
          color: "#ffffff",
          weight: 2,
          fillColor: "#2563eb",
          fillOpacity: 1,
          pane: USER_LOCATION_PANE,
          renderer,
          bubblingMouseEvents: false,
        }).addTo(map);
        dotRef.current.bindTooltip("Tu ubicación", { direction: "top", offset: [0, -6] });
        return;
      }
      accuracyRef.current.setLatLng(latlng);
      accuracyRef.current.setRadius(radius);
      dotRef.current.setLatLng(latlng);
      dotRef.current.bringToFront();
    },
    [map]
  );

  const clear = useCallback(() => {
    accuracyRef.current?.remove();
    dotRef.current?.remove();
    accuracyRef.current = null;
    dotRef.current = null;
    pendingRef.current = null;
  }, []);

  useEffect(() => {
    const start = () => {
      zoomingRef.current = true;
    };
    const end = () => {
      zoomingRef.current = false;
      if (pendingRef.current) {
        apply(pendingRef.current);
        pendingRef.current = null;
      }
    };
    map.on("zoomstart", start);
    map.on("zoomend", end);
    map.on("moveend", end);
    return () => {
      map.off("zoomstart", start);
      map.off("zoomend", end);
      map.off("moveend", end);
      clear();
    };
  }, [apply, clear, map]);

  useEffect(() => {
    if (!location) {
      clear();
      return;
    }
    if (zoomingRef.current || mapZooming(map)) {
      pendingRef.current = location;
      return;
    }
    apply(location);
  }, [apply, clear, location, map]);

  return null;
}
