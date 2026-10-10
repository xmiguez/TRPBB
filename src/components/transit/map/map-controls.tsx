"use client";

import { useCallback, useEffect, useRef } from "react";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import {
  boundsOf,
  eventToCoordinates,
  frameSignature,
  latLngForVisibleView,
  lngLatDistance,
  mapSize,
  mapZooming,
  overlayFeaturesAt,
  readSheetInsets,
  visibleCenterShift,
  visibleFitPadding,
} from "@/components/transit/map/helpers";
import { applyMarkerScale } from "@/components/transit/map/html-markers";
import { useMap } from "@/components/transit/map/map-context";
import type { UserLocation } from "@/components/transit/map/types";
import type { Coordinates } from "@/lib/types";
import { useLatest } from "@/lib/use-latest";

export function BindMap({ mapRef }: { mapRef: { current: MapboxMap | null } }) {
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
    const center = latLngForVisibleView(map, stop, zoom, STOP_CARD_RESERVE);
    map.flyTo({ center: [center.lng, center.lat], zoom, duration: 800 });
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
        const point = eventToCoordinates(map, last);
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
    const contextMenu = (event: MapMouseEvent) => {
      event.preventDefault();
      placeAt(event.lngLat.lat, event.lngLat.lng);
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

export function MapBackgroundClick({
  onClick,
}: {
  onClick: (event: { lat: number; lng: number }) => void;
}) {
  const map = useMap();

  useEffect(() => {
    const handler = (event: MapMouseEvent) => {
      if (overlayFeaturesAt(map, event.point).length > 0) return;
      onClick({ lat: event.lngLat.lat, lng: event.lngLat.lng });
    };
    map.on("click", handler);
    return () => {
      map.off("click", handler);
    };
  }, [map, onClick]);

  return null;
}

export function MapCursor({ picking }: { picking: boolean }) {
  const map = useMap();

  useEffect(() => {
    const cursor = picking ? "crosshair" : "";
    map.getContainer().style.cursor = cursor;
    map.getCanvas().style.cursor = cursor;
    return () => {
      map.getContainer().style.cursor = "";
      map.getCanvas().style.cursor = "";
    };
  }, [map, picking]);

  return null;
}

// Markers are fixed-size DOM, so the bus icons read their size from CSS variables
// that follow the zoom: full size at street level, smaller as the map zooms out.
export function BusScale() {
  const map = useMap();

  useEffect(() => {
    const onEnd = () => applyMarkerScale(map);
    applyMarkerScale(map);
    map.on("zoomend", onEnd);
    return () => {
      map.off("zoomend", onEnd);
    };
  }, [map]);

  return null;
}

export function MapFrame({
  positions,
  cameraToken,
  skipFit = false,
  holdCamera = false,
  paused = false,
  sheetKey = "",
}: {
  positions: Coordinates[];
  cameraToken: string;
  skipFit?: boolean;
  /** A bus follow owns the camera, so sheet shifts must not pan it away. */
  holdCamera?: boolean;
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
  const holdRef = useLatest(holdCamera);

  useEffect(() => {
    const container = map.getContainer();
    const observer = new ResizeObserver(() => {
      map.resize();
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
    (next: Coordinates[], force: boolean) => {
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
      map.fitBounds(boundsOf(next), {
        padding: visibleFitPadding(mapSize(map), insets),
        maxZoom: 16,
        duration: 500,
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
    if (pausedRef.current || holdRef.current) return;
    if (skipFit) {
      if (!previous) return;
      const size = mapSize(map);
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
      map.panBy([dx, dy], { duration: 200 });
      return;
    }
    userMoved.current = false;
    showPositions(positionsRef.current, true);
  }, [holdRef, map, pausedRef, positionsRef, sheetKey, showPositions, skipFit]);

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
    const target = latLngForVisibleView(map, location, zoom);
    if (!didFly.current || recenter) {
      didFly.current = true;
      map.flyTo({ center: [target.lng, target.lat], zoom, duration: 650 });
      return;
    }
    const here = map.getCenter();
    if (lngLatDistance({ lat: here.lat, lng: here.lng }, target) < 10) return;
    map.jumpTo({ center: [target.lng, target.lat] });
  }, [follow, location, map, sheetKey, token]);

  return null;
}
