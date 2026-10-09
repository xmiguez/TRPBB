"use client";

import { useCallback, useEffect, useRef } from "react";
import { Marker } from "mapbox-gl";
import { mapZooming, metersToPixels } from "@/components/transit/map/helpers";
import { trackHtmlMarker } from "@/components/transit/map/html-markers";
import { useMap } from "@/components/transit/map/map-context";
import type { UserLocation } from "@/components/transit/map/types";

function locationHtml(accuracyPx: number) {
  const size = Math.max(22, Math.round(accuracyPx * 2));
  return `<div title="Tu ubicación" style="position:relative;width:${size}px;height:${size}px;pointer-events:none">
    <div style="position:absolute;inset:0;border-radius:999px;background:rgba(37,99,235,0.08);border:0.75px solid rgba(37,99,235,0.5)"></div>
    <div style="position:absolute;left:50%;top:50%;width:11px;height:11px;margin:-5.5px 0 0 -5.5px;border-radius:999px;background:#2563eb;border:2px solid #fff;box-shadow:0 1px 4px rgba(15,23,42,.4)"></div>
  </div>`;
}

export function UserLocationLayer({ location }: { location: UserLocation | null }) {
  const map = useMap();
  const markerRef = useRef<Marker | null>(null);
  const untrackRef = useRef<(() => void) | null>(null);
  const pendingRef = useRef<UserLocation | null>(null);
  const zoomingRef = useRef(false);

  const apply = useCallback(
    (next: UserLocation) => {
      const radius = Math.min(Math.max(next.accuracy, 12), 300);
      const accuracyPx = metersToPixels(map, radius, next.lat);
      const html = locationHtml(accuracyPx);
      if (!markerRef.current) {
        const el = document.createElement("div");
        el.className = "live-bus-icon";
        el.style.zIndex = "1000";
        el.innerHTML = html;
        markerRef.current = new Marker({
          element: el,
          anchor: "center",
          pitchAlignment: "viewport",
          rotationAlignment: "viewport",
        })
          .setLngLat([next.lng, next.lat])
          .addTo(map);
        untrackRef.current = trackHtmlMarker(markerRef.current);
        return;
      }
      markerRef.current.getElement().innerHTML = html;
      markerRef.current.setLngLat([next.lng, next.lat]);
    },
    [map]
  );

  const clear = useCallback(() => {
    untrackRef.current?.();
    untrackRef.current = null;
    markerRef.current?.remove();
    markerRef.current = null;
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
