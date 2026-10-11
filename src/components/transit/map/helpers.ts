import {
  LngLat,
  LngLatBounds,
  type LayerSpecification,
  type Map as MapboxMap,
  type MapboxGeoJSONFeature,
  type PointLike,
  type StyleSpecification,
} from "mapbox-gl";
import { CITY_CENTER, MAPBOX_TOKEN, mapboxStyle } from "@/components/transit/map/constants";
import type { MapStop } from "@/lib/map-stops";
import type { TripPlace } from "@/lib/plan-trip";
import type { Coordinates, LiveBus } from "@/lib/types";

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

export function placeFromGps(fix: { lat: number; lng: number }): TripPlace {
  return {
    id: `geo:${fix.lat.toFixed(5)},${fix.lng.toFixed(5)}`,
    label: "Mi ubicación",
    lat: fix.lat,
    lng: fix.lng,
  };
}

export function isGpsPlace(place: TripPlace | null | undefined) {
  return Boolean(place?.id.startsWith("geo:"));
}

/** A selected bus or train becomes an origin (or destination) at its current position. */
export function placeFromVehicle(
  bus: LiveBus,
  fallback?: { serviceId?: string; code?: string }
): TripPlace {
  const train = Boolean(bus.estimated);
  const code = bus.code?.trim() || fallback?.code?.trim() || bus.lineId?.replace(/^line-/, "") || "";
  const departure = train ? (bus.plate.split("-").at(-1) ?? "") : "";
  const label = train
    ? `Tren ${[code, departure].filter(Boolean).join(" · ")}`
    : code
      ? `Micro ${code} · ${bus.plate}`
      : `Micro ${bus.plate}`;
  const serviceId =
    fallback?.serviceId ||
    (code && bus.direction ? `${code}-${bus.direction}` : undefined);
  return {
    id: `${train ? "train" : "bus"}:${bus.plate}`,
    label,
    lat: bus.lat,
    lng: bus.lng,
    kind: train ? "train" : "bus",
    hint: train ? "Tren" : "Micro",
    serviceId,
    plate: bus.plate,
  };
}

export type SheetInsets = { bottom: number; left: number };

/**
 * Space on the map covered by the bottom sheet (phones) or the side panel (desktop).
 * The shell publishes it as `--sheet-h` / `--sheet-w`; those can hold `dvh`, `rem`
 * or `env()` values, so a probe element resolves them to pixels.
 */
export function readSheetInsets(container: HTMLElement): SheetInsets {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:absolute;visibility:hidden;pointer-events:none;width:var(--sheet-w,0px);height:var(--sheet-h,0px)";
  // The shell sets the variables. The map node does not always inherit them,
  // so measure on the element that actually publishes them.
  const host = container.closest<HTMLElement>("[style*='--sheet-w']") ?? container;
  host.appendChild(probe);
  const insets = { bottom: probe.offsetHeight, left: probe.offsetWidth };
  probe.remove();
  return insets;
}

/**
 * Pixel shift from the map's geometric centre to the centre of the uncovered
 * area (above the sheet, right of the side panel). Add this to a projected
 * lat/lng so flyTo/panTo land in that visible hole.
 */
export function visibleCenterShift(
  size: { x: number; y: number },
  insets: SheetInsets,
  extraBottom = 0
) {
  const bottom = Math.min(Math.max(insets.bottom + extraBottom, 0), size.y * 0.72);
  const left = Math.min(Math.max(insets.left, 0), size.x * 0.5);
  return { x: left ? -left / 2 : 0, y: bottom / 2 };
}

export function mapSize(map: MapboxMap) {
  const container = map.getContainer();
  return { x: container.clientWidth, y: container.clientHeight };
}

export function lngLat(point: Coordinates): [number, number] {
  return [point.lng, point.lat];
}

function projectAtZoom(map: MapboxMap, point: Coordinates, zoom: number) {
  const now = map.getZoom();
  const projected = map.project(lngLat(point));
  if (Math.abs(zoom - now) < 1e-6) return projected;
  const center = map.project(map.getCenter());
  const k = 2 ** (zoom - now);
  return {
    x: center.x + (projected.x - center.x) * k,
    y: center.y + (projected.y - center.y) * k,
  };
}

function unprojectAtZoom(
  map: MapboxMap,
  pixel: { x: number; y: number },
  zoom: number
): Coordinates {
  const now = map.getZoom();
  if (Math.abs(zoom - now) < 1e-6) {
    const ll = map.unproject([pixel.x, pixel.y]);
    return { lat: ll.lat, lng: ll.lng };
  }
  const center = map.project(map.getCenter());
  const k = 2 ** (zoom - now);
  const ll = map.unproject([
    center.x + (pixel.x - center.x) / k,
    center.y + (pixel.y - center.y) / k,
  ]);
  return { lat: ll.lat, lng: ll.lng };
}

export function latLngForVisibleView(
  map: MapboxMap,
  point: Coordinates,
  zoom: number,
  extraBottom = 0
): Coordinates {
  const shift = visibleCenterShift(
    mapSize(map),
    readSheetInsets(map.getContainer()),
    extraBottom
  );
  const projected = projectAtZoom(map, point, zoom);
  return unprojectAtZoom(map, { x: projected.x + shift.x, y: projected.y + shift.y }, zoom);
}

export function visibleFitPadding(size: { x: number; y: number }, insets: SheetInsets) {
  const shift = visibleCenterShift(size, insets);
  const top = insets.bottom > 0 ? 56 : 40;
  return {
    top,
    right: 40,
    bottom: 40 + shift.y * 2,
    left: 40 - shift.x * 2,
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

export function frameSignature(positions: Coordinates[]) {
  if (positions.length === 0) return "city";
  const point = (value: Coordinates) =>
    `${value.lat.toFixed(4)},${value.lng.toFixed(4)}`;
  const middle = positions[Math.floor(positions.length / 2)];
  return `${positions.length}:${point(positions[0])}:${point(middle)}:${point(positions[positions.length - 1])}`;
}

export function mapZooming(map: MapboxMap) {
  return map.isZooming();
}

/** False once Mapbox has torn down the style (`map.remove` / `setStyle`). */
export function mapHasStyle(map: MapboxMap) {
  try {
    return Array.isArray(map.getStyle()?.layers);
  } catch {
    return false;
  }
}

export function overlayFeaturesAt(map: MapboxMap, point: PointLike): MapboxGeoJSONFeature[] {
  if (!mapHasStyle(map)) return [];
  const layers = (map.getStyle()?.layers ?? [])
    .map((layer) => layer.id)
    .filter((id) => id.startsWith("trpbb-") && Boolean(map.getLayer(id)));
  if (layers.length === 0) return [];
  return map.queryRenderedFeatures(point, { layers });
}

const SNAP_TRANSITION = { duration: 0, delay: 0 };
const themedStyleCache = new Map<string, StyleSpecification>();

/** Keep in sync with the html/body background in globals.css. Safari samples that paint, not the canvas. */
export function basemapLand(dark: boolean, satellite = false) {
  if (satellite) return "#1b1f1c";
  return dark ? "#0e0e0e" : "#f2f2ea";
}

type ThemeOps = {
  paint: (property: string, value: unknown) => void;
  hide: () => void;
};

function applyLayerTheme(id: string, type: string, dark: boolean, ops: ThemeOps) {
  const land = basemapLand(dark);
  const water = dark ? "#0b0b0b" : "#d5e1e8";
  const park = dark ? "#0e0e0e" : "#e4edd4";
  const roadMinor = dark ? "#1c1c1c" : null;
  const roadMajor = dark ? "#2a2a2a" : null;

  if (type === "background" || id === "land") {
    ops.paint("background-color", land);
  }
  if ((id === "water" || id.startsWith("water-")) && (type === "fill" || type === "line")) {
    ops.paint(type === "line" ? "line-color" : "fill-color", water);
  }
  if (
    type === "fill-extrusion" ||
    id === "building" ||
    id.startsWith("building") ||
    id.includes("land-structure")
  ) {
    ops.hide();
  }
  if (type === "fill" && /park|wood|grass|national-park|landcover|landuse/.test(id)) {
    ops.paint("fill-color", park);
  }
  if (
    type === "line" &&
    /road|bridge|tunnel|path|street|motorway|pedestrian|steps|guideway|aeroway/.test(id)
  ) {
    if (roadMajor && /motorway|trunk|primary|major|highway/.test(id)) {
      ops.paint("line-color", roadMajor);
    } else if (roadMinor) {
      ops.paint("line-color", roadMinor);
    }
  }
  if (type === "line" && id.startsWith("admin") && dark) {
    ops.paint("line-color", "#1a1a1a");
    ops.paint("line-opacity", 0.35);
  }
  if (type === "symbol") {
    if (/poi|airport|transit|food|lodging|medical|shop|golf|education/.test(id)) {
      ops.hide();
    } else if (dark) {
      ops.paint("text-color", "#8a8a8a");
      ops.paint("text-halo-color", land);
      ops.paint("text-halo-width", 1.1);
    }
  }
  if (type === "hillshade" || id.includes("hillshade")) {
    ops.hide();
  }
}

function setPaint(map: MapboxMap, id: string, property: string, value: unknown) {
  if (!mapHasStyle(map) || !map.getLayer(id)) return;
  try {
    map.setPaintProperty(id, `${property}-transition` as never, SNAP_TRANSITION as never);
    map.setPaintProperty(id, property as never, value as never, { validate: false });
  } catch {
    // Layer exists but does not accept this paint property.
  }
}

function hideLayer(map: MapboxMap, id: string) {
  if (!mapHasStyle(map) || !map.getLayer(id)) return;
  try {
    map.setLayoutProperty(id, "visibility", "none");
  } catch {
    // Ignore unknown layout properties.
  }
}

function mutableLayer(layer: LayerSpecification) {
  return layer as LayerSpecification & {
    paint?: Record<string, unknown>;
    layout?: Record<string, unknown>;
  };
}

/** Bake Positron / Dark Matter colors into the style JSON before Mapbox paints it. */
export function tintBasemapStyle(style: StyleSpecification, dark: boolean) {
  style.transition = SNAP_TRANSITION;
  for (const layer of style.layers) {
    const mutable = mutableLayer(layer);
    applyLayerTheme(layer.id, layer.type, dark, {
      paint(property, value) {
        mutable.paint = mutable.paint ?? {};
        mutable.paint[property] = value;
        mutable.paint[`${property}-transition`] = SNAP_TRANSITION;
      },
      hide() {
        mutable.layout = mutable.layout ?? {};
        mutable.layout.visibility = "none";
      },
    });
  }
  return style;
}

export async function loadThemedBasemap(dark: boolean): Promise<StyleSpecification> {
  const key = dark ? "dark-flat" : "light-flat";
  const cached = themedStyleCache.get(key);
  if (cached) return structuredClone(cached);

  const path = mapboxStyle(dark).replace(/^mapbox:\/\/styles\//, "");
  const response = await fetch(`https://api.mapbox.com/styles/v1/${path}?access_token=${MAPBOX_TOKEN}`);
  if (!response.ok) throw new Error(`Mapbox style ${response.status}`);
  const style = tintBasemapStyle((await response.json()) as StyleSpecification, dark);
  themedStyleCache.set(key, style);
  return structuredClone(style);
}

/** Tint light-v11 / dark-v11 toward the old CARTO Positron and Dark Matter look. */
export function applyBasemapTheme(map: MapboxMap, dark: boolean) {
  if (!mapHasStyle(map)) return;
  for (const layer of map.getStyle()?.layers ?? []) {
    applyLayerTheme(layer.id, layer.type, dark, {
      paint: (property, value) => setPaint(map, layer.id, property, value),
      hide: () => hideLayer(map, layer.id),
    });
  }
}

export function metersToPixels(map: MapboxMap, meters: number, lat: number) {
  const metersPerPixel =
    (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
  return meters / metersPerPixel;
}

export function boundsOf(points: Coordinates[]) {
  const bounds = new LngLatBounds();
  for (const point of points) bounds.extend([point.lng, point.lat]);
  if (points.length === 1) {
    bounds.extend([points[0].lng + 0.002, points[0].lat + 0.002]);
    bounds.extend([points[0].lng - 0.002, points[0].lat - 0.002]);
  }
  return bounds;
}

export function lngLatDistance(a: Coordinates, b: Coordinates) {
  return new LngLat(a.lng, a.lat).distanceTo(new LngLat(b.lng, b.lat));
}

export type ViewBox = {
  west: number;
  south: number;
  east: number;
  north: number;
  containsLatLng: (lat: number, lng: number) => boolean;
  containsBox: (other: ViewBox) => boolean;
};

export function viewBoxFromMap(map: MapboxMap, pad = 0): ViewBox {
  const bounds = map.getBounds() ?? new LngLatBounds(lngLat(CITY_CENTER), lngLat(CITY_CENTER));
  const ne = bounds.getNorthEast();
  const sw = bounds.getSouthWest();
  const latPad = (ne.lat - sw.lat) * pad;
  const lngPad = (ne.lng - sw.lng) * pad;
  const west = sw.lng - lngPad;
  const south = sw.lat - latPad;
  const east = ne.lng + lngPad;
  const north = ne.lat + latPad;
  return {
    west,
    south,
    east,
    north,
    containsLatLng: (lat, lng) => lat >= south && lat <= north && lng >= west && lng <= east,
    containsBox: (other) =>
      other.west >= west && other.east <= east && other.south >= south && other.north <= north,
  };
}
