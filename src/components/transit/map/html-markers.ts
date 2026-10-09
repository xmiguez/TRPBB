import type { Map as MapboxMap, Marker } from "mapbox-gl";
import { mapHasStyle } from "@/components/transit/map/helpers";

const tracked = new Set<Marker>();
let paused = false;
let mapRef: MapboxMap | null = null;

const BUS_FULL_SIZE_ZOOM = 16;
const VEHICLE_BOOST = 1.2;

export function isUserZooming() {
  return paused;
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

/** Mapbox repositions every HTML marker on each zoom frame; detach them until it ends. */
export function trackHtmlMarker(marker: Marker) {
  tracked.add(marker);
  if (paused) marker.remove();
  return () => {
    tracked.delete(marker);
  };
}

export function bindHtmlMarkerZoomPause(map: MapboxMap) {
  mapRef = map;
  applyMarkerScale(map);

  const pause = (event: { type: "zoomstart"; target: MapboxMap }) => {
    const originalEvent =
      "originalEvent" in event ? (event as { originalEvent?: Event }).originalEvent : undefined;
    // flyTo/easeTo have no originalEvent; keep markers on programmatic camera moves.
    if (!originalEvent || paused) return;
    paused = true;
    for (const marker of tracked) marker.remove();
  };
  const resume = () => {
    if (!paused) return;
    paused = false;
    if (!mapHasStyle(map)) return;
    applyMarkerScale(map);
    for (const marker of tracked) marker.addTo(map);
  };

  map.on("zoomstart", pause);
  map.on("zoomend", resume);
  return () => {
    map.off("zoomstart", pause);
    map.off("zoomend", resume);
    if (mapRef === map) {
      mapRef = null;
      paused = false;
      tracked.clear();
    }
  };
}
