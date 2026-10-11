import type { Map as MapboxMap, Marker } from "mapbox-gl";
import { mapHasStyle } from "@/components/transit/map/helpers";

const tracked = new Set<Marker>();
let paused = false;
let zooming = false;
let mapRef: MapboxMap | null = null;
const settled = new Set<() => void>();

const BUS_FULL_SIZE_ZOOM = 16;
const VEHICLE_BOOST = 1.2;

export function isUserZooming() {
  return paused;
}

/** True during any zoom, including the fly that starts when GPS following turns on. */
export function isMapZooming() {
  return zooming;
}

/**
 * Runs immediately when the camera is still, or once the current zoom ends.
 * A position or icon update that arrives mid-zoom is kept and applied then.
 */
export function whenZoomSettles(fn: () => void) {
  if (!zooming) {
    fn();
    return () => {};
  }
  settled.add(fn);
  return () => {
    settled.delete(fn);
  };
}

function settleZoom() {
  zooming = false;
  const pending = [...settled];
  settled.clear();
  for (const fn of pending) fn();
}

export function applyMarkerScale(map: MapboxMap) {
  const container = map.getContainer();
  const zoom = map.getZoom();
  const k = 2 ** (0.6 * (zoom - BUS_FULL_SIZE_ZOOM));
  const write = (name: string, value: number) => {
    container.style.setProperty(name, (Math.round(value * 20) / 20).toFixed(2));
  };
  write("--bus-scale", Math.min(1.5, Math.max(0.6, k * VEHICLE_BOOST)));
  write("--fleet-scale", Math.min(1, Math.max(0.8, k)));
  write("--pin-scale", Math.min(1, Math.max(0.6, k)));
  write("--pin-letter-scale", Math.min(1, Math.max(0.75, k)));
}

/** Glide and icon rewrites wait out a user zoom; the marker itself stays on the map. */
export function trackHtmlMarker(marker: Marker) {
  tracked.add(marker);
  return () => {
    tracked.delete(marker);
  };
}

export function bindHtmlMarkerZoomPause(map: MapboxMap) {
  mapRef = map;
  applyMarkerScale(map);

  const pause = (event: { type: "zoomstart"; target: MapboxMap }) => {
    zooming = true;
    const originalEvent =
      "originalEvent" in event ? (event as { originalEvent?: Event }).originalEvent : undefined;
    // flyTo/easeTo have no originalEvent; those camera moves keep the glide running.
    if (!originalEvent) return;
    paused = true;
  };
  const resumeScale = () => {
    if (mapHasStyle(map)) applyMarkerScale(map);
  };
  const resume = () => {
    const userZoom = paused;
    paused = false;
    if (userZoom) resumeScale();
    settleZoom();
  };

  map.on("zoomstart", pause);
  map.on("zoom", resumeScale);
  map.on("zoomend", resume);
  return () => {
    map.off("zoomstart", pause);
    map.off("zoom", resumeScale);
    map.off("zoomend", resume);
    if (mapRef === map) {
      mapRef = null;
      paused = false;
      zooming = false;
      settled.clear();
      tracked.clear();
    }
  };
}
