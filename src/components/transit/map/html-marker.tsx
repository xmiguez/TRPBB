"use client";

import { useLayoutEffect, useRef } from "react";
import { Marker } from "mapbox-gl";
import type { HtmlIcon } from "@/components/transit/map/icons";
import { trackHtmlMarker } from "@/components/transit/map/html-markers";
import { useMap } from "@/components/transit/map/map-context";

export function HtmlMarker({
  lat,
  lng,
  icon,
  zIndex = 0,
  title,
}: {
  lat: number;
  lng: number;
  icon: HtmlIcon;
  zIndex?: number;
  title?: string;
}) {
  const map = useMap();
  const markerRef = useRef<Marker | null>(null);

  const placed = Number.isFinite(lat) && Number.isFinite(lng);
  useLayoutEffect(() => {
    if (!placed) return;
    const el = document.createElement("div");
    el.className = "live-bus-icon";
    const marker = new Marker({
      element: el,
      anchor: "top-left",
      pitchAlignment: "viewport",
      rotationAlignment: "viewport",
    })
      .setLngLat([lng, lat])
      .addTo(map);
    markerRef.current = marker;
    const untrack = trackHtmlMarker(marker);
    return () => {
      untrack();
      marker.remove();
      markerRef.current = null;
    };
    // Position updates go through setLngLat below; remounting here would flicker chips.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount once the pin has a valid coordinate
  }, [map, placed]);

  useLayoutEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    const el = marker.getElement();
    el.style.zIndex = String(zIndex);
    el.innerHTML = icon.html;
    if (title) el.title = title;
    marker.setOffset([-icon.anchorX, -icon.anchorY]);
  }, [icon, title, zIndex]);

  useLayoutEffect(() => {
    if (!placed) return;
    markerRef.current?.setLngLat([lng, lat]);
  }, [lat, lng, placed]);

  return null;
}
