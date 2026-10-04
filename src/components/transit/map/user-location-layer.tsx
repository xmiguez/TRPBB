"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  circle,
  circleMarker,
  type Circle as LeafletCircle,
  type CircleMarker as LeafletCircleMarker,
} from "leaflet";
import { useMap } from "react-leaflet";
import { mapZooming } from "@/components/transit/map/helpers";
import type { UserLocation } from "@/components/transit/map/types";

export function UserLocationLayer({ location }: { location: UserLocation | null }) {
  const map = useMap();
  const accuracyRef = useRef<LeafletCircle | null>(null);
  const dotRef = useRef<LeafletCircleMarker | null>(null);
  const pendingRef = useRef<UserLocation | null>(null);
  const zoomingRef = useRef(false);

  const apply = useCallback(
    (next: UserLocation) => {
      const latlng: [number, number] = [next.lat, next.lng];
      const radius = Math.min(Math.max(next.accuracy, 12), 300);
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
          bubblingMouseEvents: false,
        }).addTo(map);
        dotRef.current.bindTooltip("Tu ubicación", { direction: "top", offset: [0, -6] });
        return;
      }
      accuracyRef.current.setLatLng(latlng);
      accuracyRef.current.setRadius(radius);
      dotRef.current.setLatLng(latlng);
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
