"use client";

import { useCallback, useEffect, useRef } from "react";
import {
  DomEvent,
  latLngBounds,
  type LatLngExpression,
  type LeafletMouseEvent,
  type Map as LeafletMap,
  type ZoomAnimEvent,
} from "leaflet";
import { useMap } from "react-leaflet";
import {
  frameSignature,
  latLngForVisibleView,
  mapZooming,
  readSheetInsets,
  visibleCenterShift,
  visibleFitPadding,
} from "@/components/transit/map/helpers";
import type { UserLocation } from "@/components/transit/map/types";
import { useLatest } from "@/lib/use-latest";

export function BindMap({ mapRef }: { mapRef: { current: LeafletMap | null } }) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
    return () => {
      mapRef.current = null;
    };
  }, [map, mapRef]);
  return null;
}

export function FlyToStop({
  request,
}: {
  request: { stop: { lat: number; lng: number }; nonce: number } | null;
}) {
  const map = useMap();
  const nonce = request?.nonce;
  const target = useLatest(request?.stop ?? null);

  useEffect(() => {
    const stop = target.current;
    if (!nonce || !stop) return;
    const zoom = Math.max(map.getZoom(), 17);
    map.flyTo(latLngForVisibleView(map, [stop.lat, stop.lng], zoom, STOP_CARD_RESERVE), zoom, {
      duration: 0.8,
    });
  }, [map, nonce, target]);
  return null;
}

const STOP_CARD_RESERVE = 200;

export function MapHold({
  enabled,
  onHold,
}: {
  enabled: boolean;
  onHold: (lat: number, lng: number) => void;
}) {
  const map = useMap();
  const onHoldRef = useLatest(onHold);

  useEffect(() => {
    if (!enabled) return;
    const container = map.getContainer();
    let timer = 0;
    let start: { x: number; y: number; event: PointerEvent } | null = null;
    let last: PointerEvent | null = null;
    let lastHold = 0;
    let held = false;
    let releaseGuard = 0;

    // Lifting the finger after a hold would otherwise "tap" whatever is underneath
    // (a stop, a bus, the map itself) and undo or hijack the point just marked.
    const swallowClick = (event: Event) => {
      event.stopPropagation();
      event.preventDefault();
      container.removeEventListener("click", swallowClick, true);
      window.clearTimeout(releaseGuard);
    };
    const armClickGuard = () => {
      container.removeEventListener("click", swallowClick, true);
      container.addEventListener("click", swallowClick, true);
      window.clearTimeout(releaseGuard);
      releaseGuard = window.setTimeout(
        () => container.removeEventListener("click", swallowClick, true),
        600
      );
    };

    const placeAt = (lat: number, lng: number) => {
      const now = Date.now();
      if (now - lastHold < 700) return;
      lastHold = now;
      held = true;
      window.getSelection()?.removeAllRanges();
      onHoldRef.current(lat, lng);
    };
    const clear = () => {
      window.clearTimeout(timer);
      timer = 0;
      start = null;
      last = null;
    };
    const pointers = new Set<number>();
    const down = (event: PointerEvent) => {
      pointers.add(event.pointerId);
      if (pointers.size > 1) {
        clear();
        return;
      }
      if (event.pointerType === "mouse" && event.button !== 0) return;
      start = { x: event.clientX, y: event.clientY, event };
      last = event;
      timer = window.setTimeout(() => {
        if (!start || !last) return;
        const point = map.mouseEventToLatLng(last);
        placeAt(point.lat, point.lng);
        if (typeof navigator !== "undefined" && navigator.vibrate) {
          navigator.vibrate(12);
        }
        clear();
      }, 450);
    };
    const move = (event: PointerEvent) => {
      if (!start) return;
      last = event;
      if (pointers.size > 1 || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 28) {
        clear();
      }
    };
    const up = (event: PointerEvent) => {
      pointers.delete(event.pointerId);
      clear();
      if (held && pointers.size === 0) {
        held = false;
        armClickGuard();
      }
    };
    const contextMenu = (event: LeafletMouseEvent) => {
      event.originalEvent?.preventDefault();
      placeAt(event.latlng.lat, event.latlng.lng);
    };
    const blockMenu = (event: Event) => event.preventDefault();

    container.addEventListener("pointerdown", down);
    container.addEventListener("pointermove", move);
    container.addEventListener("pointerup", up);
    container.addEventListener("pointercancel", up);
    container.addEventListener("contextmenu", blockMenu);
    container.addEventListener("selectstart", blockMenu);
    map.on("contextmenu", contextMenu);
    return () => {
      clear();
      window.clearTimeout(releaseGuard);
      container.removeEventListener("click", swallowClick, true);
      container.removeEventListener("selectstart", blockMenu);
      container.removeEventListener("pointerdown", down);
      container.removeEventListener("pointermove", move);
      container.removeEventListener("pointerup", up);
      container.removeEventListener("pointercancel", up);
      container.removeEventListener("contextmenu", blockMenu);
      map.off("contextmenu", contextMenu);
    };
  }, [enabled, map, onHoldRef]);

  return null;
}

export function MapBackgroundClick({ onClick }: { onClick: (event: LeafletMouseEvent) => void }) {
  const map = useMap();

  useEffect(() => {
    map.on("click", onClick);
    return () => {
      map.off("click", onClick);
    };
  }, [map, onClick]);

  return null;
}

export function MapCursor({ picking }: { picking: boolean }) {
  const map = useMap();

  useEffect(() => {
    map.getContainer().style.cursor = picking ? "crosshair" : "";
    return () => {
      map.getContainer().style.cursor = "";
    };
  }, [map, picking]);

  return null;
}

const BUS_FULL_SIZE_ZOOM = 16;
const VEHICLE_BOOST = 1.2;

// Markers are fixed-size DOM, so the bus icons read their size from CSS variables
// that follow the zoom: full size at street level, smaller as the map zooms out.
// Each kind has its own floor so buses and fleet codes stay readable and the
// Sube/Baja chips and A/B pins stop dwarfing them from far away.
export function BusScale() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    const written: Record<string, string> = {};
    const write = (name: string, value: number) => {
      const text = (Math.round(value * 20) / 20).toFixed(2);
      if (written[name] === text) return;
      written[name] = text;
      container.style.setProperty(name, text);
    };
    // Steps of 0.05 and no writes at the clamps: a wheel zoom fires an event per
    // frame and every variable change restyles every marker on the map.
    const apply = (zoom: number) => {
      const k = 2 ** (0.6 * (zoom - BUS_FULL_SIZE_ZOOM));
      write("--bus-scale", Math.min(1.5, Math.max(0.6, k * VEHICLE_BOOST)));
      write("--fleet-scale", Math.min(1, Math.max(0.8, k)));
      write("--pin-scale", Math.min(1, Math.max(0.6, k)));
      write("--pin-letter-scale", Math.min(1, Math.max(0.75, k)));
    };
    const onZoom = () => apply(map.getZoom());
    const onAnimate = (event: ZoomAnimEvent) => apply(event.zoom);

    apply(map.getZoom());
    map.on("zoom zoomend", onZoom);
    map.on("zoomanim", onAnimate);
    return () => {
      map.off("zoom zoomend", onZoom);
      map.off("zoomanim", onAnimate);
    };
  }, [map]);

  return null;
}

export function SmoothWheelZoom() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    const view = map as typeof map & {
      _stop: () => void;
      _moveStart: (zoomChanged: boolean, noMoveStart: boolean) => void;
      _move: (center: ReturnType<typeof map.getCenter>, zoom: number) => void;
      _moveEnd: (zoomChanged: boolean) => void;
    };

    let wheeling = false;
    let moved = false;
    let frame = 0;
    let timeout = 0;
    let goalZoom = map.getZoom();
    let prevZoom = map.getZoom();
    let prevCenter = map.getCenter();
    let centerPoint = map.getSize().divideBy(2);
    let wheelPoint = centerPoint;
    let wheelLatLng = map.getCenter();

    const update = () => {
      if (!prevCenter.equals(map.getCenter()) || prevZoom !== map.getZoom()) return;

      const zoom = Math.round((map.getZoom() + (goalZoom - map.getZoom()) * 0.35) * 100) / 100;
      const delta = wheelPoint.subtract(centerPoint);
      const center =
        delta.x === 0 && delta.y === 0
          ? map.getCenter()
          : map.unproject(map.project(wheelLatLng, zoom).subtract(delta), zoom);

      if (!moved) {
        view._moveStart(true, false);
        moved = true;
      }

      view._move(center, zoom);
      prevCenter = map.getCenter();
      prevZoom = map.getZoom();
      frame = window.requestAnimationFrame(update);
    };

    const onWheel = (event: WheelEvent) => {
      const delta = DomEvent.getWheelDelta(event);
      if (!delta) return;
      DomEvent.preventDefault(event);

      if (!wheeling) {
        wheeling = true;
        moved = false;
        view._stop();
        goalZoom = map.getZoom();
        prevZoom = map.getZoom();
        prevCenter = map.getCenter();
        centerPoint = map.getSize().divideBy(2);
        frame = window.requestAnimationFrame(update);
      }

      goalZoom = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), goalZoom + delta / 90));
      wheelPoint = map.mouseEventToContainerPoint(event);
      wheelLatLng = map.containerPointToLatLng(wheelPoint);

      window.clearTimeout(timeout);
      timeout = window.setTimeout(() => {
        wheeling = false;
        window.cancelAnimationFrame(frame);
        if (moved) view._moveEnd(true);
      }, 180);
    };

    container.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      container.removeEventListener("wheel", onWheel);
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [map]);

  return null;
}

export function MapFrame({
  positions,
  cameraToken,
  skipFit = false,
  paused = false,
  sheetKey = "",
}: {
  positions: LatLngExpression[];
  cameraToken: string;
  skipFit?: boolean;
  /** The camera belongs to GPS following, so framing and sheet shifts stand down. */
  paused?: boolean;
  /** Changes whenever the sheet/panel over the map opens or closes. */
  sheetKey?: string;
}) {
  const map = useMap();
  const userMoved = useRef(false);
  const programmatic = useRef(false);
  const positionsRef = useLatest(positions);
  const pausedRef = useLatest(paused);

  useEffect(() => {
    const container = map.getContainer();
    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [map]);

  useEffect(() => {
    const mark = () => {
      if (!programmatic.current) userMoved.current = true;
    };
    map.on("dragstart", mark);
    map.on("zoomstart", mark);
    return () => {
      map.off("dragstart", mark);
      map.off("zoomstart", mark);
    };
  }, [map]);

  const fitted = useRef("");
  const lastInsets = useRef<{ bottom: number; left: number } | null>(null);

  const showPositions = useCallback(
    (next: LatLngExpression[], force: boolean) => {
      const insets = readSheetInsets(map.getContainer());
      const signature = `${frameSignature(next)}|${insets.bottom}|${insets.left}`;
      if (!force && (userMoved.current || signature === fitted.current)) return;
      if (next.length === 0) return;
      fitted.current = signature;
      programmatic.current = true;
      const release = () => {
        programmatic.current = false;
      };
      map.once("moveend", release);
      window.setTimeout(release, 700);

      const bounds = latLngBounds(next.length === 1 ? [next[0], next[0]] : next);
      map.fitBounds(bounds, {
        ...visibleFitPadding(map.getSize(), insets),
        maxZoom: 16,
      });
    },
    [map]
  );

  useEffect(() => {
    if (skipFit || pausedRef.current) {
      userMoved.current = true;
      return;
    }
    userMoved.current = false;
    showPositions(positionsRef.current, true);
  }, [cameraToken, pausedRef, positionsRef, showPositions, skipFit]);

  useEffect(() => {
    showPositions(positions, false);
  }, [positions, showPositions]);

  // Opening or closing Líneas/Ir re-frames into the uncovered strip.
  useEffect(() => {
    const insets = readSheetInsets(map.getContainer());
    const previous = lastInsets.current;
    lastInsets.current = insets;
    if (pausedRef.current) return;
    if (skipFit) {
      if (!previous) return;
      const size = map.getSize();
      const from = visibleCenterShift(size, previous);
      const to = visibleCenterShift(size, insets);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      if (dx === 0 && dy === 0) return;
      programmatic.current = true;
      const release = () => {
        programmatic.current = false;
      };
      map.once("moveend", release);
      window.setTimeout(release, 400);
      map.panBy([dx, dy], { animate: true, duration: 0.2 });
      return;
    }
    userMoved.current = false;
    showPositions(positionsRef.current, true);
  }, [map, pausedRef, positionsRef, sheetKey, showPositions, skipFit]);

  return null;
}

const LOCATION_ZOOM = 18;

export function FocusUser({
  location,
  follow,
  token,
  sheetKey = "",
  onUserMove,
}: {
  location: UserLocation | null;
  follow: boolean;
  token: number;
  sheetKey?: string;
  onUserMove: () => void;
}) {
  const map = useMap();
  const onUserMoveRef = useLatest(onUserMove);
  const didFly = useRef(false);
  const lastToken = useRef(token);
  const programmatic = useRef(false);

  useEffect(() => {
    const mark = () => {
      if (!programmatic.current) onUserMoveRef.current();
    };
    map.on("dragstart", mark);
    return () => {
      map.off("dragstart", mark);
    };
  }, [map, onUserMoveRef]);

  useEffect(() => {
    if (!follow) {
      didFly.current = false;
      return;
    }
    if (!location) return;
    if (mapZooming(map)) return;
    const recenter = token !== lastToken.current;
    lastToken.current = token;
    programmatic.current = true;
    const release = () => {
      programmatic.current = false;
    };
    map.once("moveend", release);
    window.setTimeout(release, 700);
    const zoom = Math.max(map.getZoom(), LOCATION_ZOOM);
    const target = latLngForVisibleView(map, [location.lat, location.lng], zoom);
    if (!didFly.current || recenter) {
      didFly.current = true;
      map.flyTo(target, zoom, { duration: 0.65 });
      return;
    }
    const here = map.getCenter();
    if (map.distance(here, target) < 10) return;
    map.panTo(target, { animate: false });
  }, [follow, location, map, sheetKey, token]);

  return null;
}
