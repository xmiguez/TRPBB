import type { Coordinates } from "@/lib/types";

export const CITY_CENTER: Coordinates = { lat: -36.827, lng: -73.05 };
export const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? "";
/** Closest official Mapbox styles to the old CARTO Positron / Dark Matter tiles. */
export const MAPBOX_LIGHT_STYLE = "mapbox://styles/mapbox/light-v11";
export const MAPBOX_DARK_STYLE = "mapbox://styles/mapbox/dark-v11";
/** Real satellite imagery with street labels, so stops and routes stay readable. */
export const MAPBOX_SATELLITE_STYLE = "mapbox://styles/mapbox/satellite-streets-v12";

export function mapboxStyle(dark: boolean, satellite = false) {
  if (satellite) return MAPBOX_SATELLITE_STYLE;
  return dark ? MAPBOX_DARK_STYLE : MAPBOX_LIGHT_STYLE;
}

export const STOP_SOURCE = "trpbb-stops";
export const STOP_LAYER = "trpbb-stops";
export const STOP_CONTEXT_LAYER = "trpbb-stops-context";
