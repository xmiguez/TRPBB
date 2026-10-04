import type { LatLngExpression, Map as LeafletMap } from "leaflet";
import type { MapStop } from "@/lib/map-stops";
import type { TripPlace } from "@/lib/plan-trip";

export const MAP_POINT_LABEL = "Punto en el mapa";

/**
 * A tapped stop marker becomes that stop; any other tap keeps the exact spot, since
 * the planner already looks for stops within walking distance of it.
 */
export function placeFromLatLng(lat: number, lng: number, stop?: MapStop): TripPlace {
  if (stop) {
    return {
      id: `stop:${stop.id}`,
      label: stop.name,
      lat: stop.lat,
      lng: stop.lng,
    };
  }
  return {
    id: `point:${lat.toFixed(5)},${lng.toFixed(5)}`,
    label: MAP_POINT_LABEL,
    lat,
    lng,
  };
}

export function readableRouteColor(color: string, dark: boolean) {
  if (!dark) return color;
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return color;
  const value = Number.parseInt(match[1], 16);
  const red = (value >> 16) & 255;
  const green = (value >> 8) & 255;
  const blue = value & 255;
  const luminance = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
  if (luminance >= 0.42) return color;
  const mix = 0.62;
  const channel = (part: number) => Math.round(part + (255 - part) * mix);
  return `#${[channel(red), channel(green), channel(blue)]
    .map((part) => part.toString(16).padStart(2, "0"))
    .join("")}`;
}

export function frameSignature(positions: LatLngExpression[]) {
  if (positions.length === 0) return "city";
  const point = (value: LatLngExpression) => {
    if (Array.isArray(value)) return `${Number(value[0]).toFixed(4)},${Number(value[1]).toFixed(4)}`;
    return `${Number(value.lat).toFixed(4)},${Number(value.lng).toFixed(4)}`;
  };
  const middle = positions[Math.floor(positions.length / 2)];
  return `${positions.length}:${point(positions[0])}:${point(middle)}:${point(positions[positions.length - 1])}`;
}

export function mapZooming(map: LeafletMap) {
  const view = map as LeafletMap & { _zooming?: boolean; _animatingZoom?: boolean };
  return Boolean(view._zooming || view._animatingZoom);
}
