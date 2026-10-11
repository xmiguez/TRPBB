"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Map as MapboxMap, MapMouseEvent } from "mapbox-gl";
import {
  boundsOf,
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
import { useCoarsePointer } from "@/components/transit/map/hooks";
import { useMap } from "@/components/transit/map/map-context";
import type { UserLocation } from "@/components/transit/map/types";
import type { Coordinates } from "@/lib/types";
import { useLatest } from "@/lib/use-latest";

export function BindMap({
  mapRef,
  onReady,
}: {
  mapRef: { current: MapboxMap | null };
  onReady?: (map: MapboxMap | null) => void;
}) {
  const map = useMap();
  useEffect(() => {
    mapRef.current = map;
    onReady?.(map);
    return () => {
      mapRef.current = null;
      onReady?.(null);
    };
  }, [map, mapRef, onReady]);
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

/** Two-finger rotate on touch screens. Mouse drag keeps north up. */
export function TouchRotate() {
  const map = useMap();
  const coarse = useCoarsePointer();

  useEffect(() => {
    const gestures = map.touchZoomRotate;
    if (coarse) gestures.enableRotation();
    else {
      gestures.disableRotation();
      if (Math.abs(map.getBearing()) > 0.5) map.easeTo({ bearing: 0, duration: 250 });
    }
    return () => {
      gestures.disableRotation();
    };
  }, [coarse, map]);

  return null;
}

/** North stays aimed at geographic north. A tap returns the map to north-up. */
export function NorthCompass({ map }: { map: MapboxMap | null }) {
  const coarse = useCoarsePointer();
  const [bearing, setBearing] = useState(0);

  useEffect(() => {
    if (!map) return;
    const sync = () => setBearing(map.getBearing());
    sync();
    map.on("rotate", sync);
    return () => {
      map.off("rotate", sync);
    };
  }, [map]);

  if (!map || (!coarse && Math.abs(bearing) < 0.5)) return null;

  return (
    <button
      type="button"
      aria-label={Math.abs(bearing) < 0.5 ? "Norte arriba" : "Volver al norte"}
      onClick={() => {
        if (Math.abs(map.getBearing()) < 0.5) return;
        map.easeTo({ bearing: 0, duration: 450 });
      }}
      className="grid size-10 shrink-0 place-items-center rounded-full bg-[#1c1c1e] shadow-[0_1px_4px_rgba(15,23,42,0.35)] ring-2 ring-white md:size-8"
    >
      <span className="block size-full" style={{ transform: `rotate(${-bearing}deg)` }}>
        <svg viewBox="0 0 40 40" className="size-full" aria-hidden>
          <circle cx="20" cy="20" r="18" fill="#1c1c1e" />
          <path d="M20 5.2v2.6M20 32.2v2.6M5.2 20h2.6M32.2 20h2.6" stroke="rgba(255,255,255,0.5)" strokeWidth="1.15" strokeLinecap="round" />
          <path d="M20 20.4 16.9 28.2 20 25.5 23.1 28.2Z" fill="#e4e4e7" />
          <path d="M20 19.4 16.6 13.6 20 12.2 23.4 13.6Z" fill="#ef4444" />
          <text
            x="20"
            y="10.6"
            textAnchor="middle"
            fill="#fff"
            fontSize="8"
            fontWeight="700"
            fontFamily="ui-sans-serif, system-ui, sans-serif"
          >
            N
          </text>
        </svg>
      </span>
    </button>
  );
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
    map.on("rotatestart", mark);
    return () => {
      map.off("dragstart", mark);
      map.off("zoomstart", mark);
      map.off("rotatestart", mark);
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
        bearing: map.getBearing(),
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

    let cancelled = false;
    const run = () => {
      if (cancelled || mapZooming(map)) return;
      const recenter = token !== lastToken.current;
      lastToken.current = token;
      const zoom = Math.max(map.getZoom(), LOCATION_ZOOM);
      const target = latLngForVisibleView(map, location, zoom);
      const first = !didFly.current || recenter;
      if (!first) {
        const here = map.getCenter();
        if (lngLatDistance({ lat: here.lat, lng: here.lng }, target) < 10) return;
      }
      programmatic.current = true;
      const release = () => {
        programmatic.current = false;
      };
      map.once("moveend", release);
      window.setTimeout(release, 700);
      if (first) {
        didFly.current = true;
        map.flyTo({ center: [target.lng, target.lat], zoom, duration: 650 });
        return;
      }
      map.jumpTo({ center: [target.lng, target.lat] });
    };

    run();
    // Fixes that arrive while the opening zoom is in flight are applied when it ends.
    map.on("zoomend", run);
    return () => {
      cancelled = true;
      map.off("zoomend", run);
    };
  }, [follow, location, map, sheetKey, token]);

  return null;
}
