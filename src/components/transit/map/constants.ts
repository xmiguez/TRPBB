import type { LatLngExpression } from "leaflet";

export const CITY_CENTER: LatLngExpression = [-36.827, -73.05];
const CARTO_KEY = process.env.NEXT_PUBLIC_CARTO_API_KEY ?? "";
export const CARTO_POSITRON = `https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`;
export const CARTO_DARK_MATTER = `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`;
