import type { LatLngExpression, Map as LeafletMap } from "leaflet";
import type { MapStop } from "@/lib/map-stops";
import type { TripPlace } from "@/lib/plan-trip";
import type { LiveBus } from "@/lib/types";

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
  container.appendChild(probe);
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

export function latLngForVisibleView(
  map: LeafletMap,
  latlng: LatLngExpression,
  zoom: number,
  extraBottom = 0
) {
  const shift = visibleCenterShift(map.getSize(), readSheetInsets(map.getContainer()), extraBottom);
  return map.unproject(map.project(latlng, zoom).add([shift.x, shift.y]), zoom);
}

export function visibleFitPadding(size: { x: number; y: number }, insets: SheetInsets) {
  const shift = visibleCenterShift(size, insets);
  const top = insets.bottom > 0 ? 56 : 40;
  return {
    paddingTopLeft: [40 - shift.x * 2, top] as [number, number],
    paddingBottomRight: [40, 40 + shift.y * 2] as [number, number],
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
