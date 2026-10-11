import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Map as MapboxMap } from "mapbox-gl";
import { viewBoxFromMap, type ViewBox } from "@/components/transit/map/helpers";
import { createLocalStore } from "@/lib/local-store";
import { useMediaQuery } from "@/lib/use-media-query";

const satelliteStore = createLocalStore("trpbb-map-satellite", false);

export function useSatelliteMap() {
  return satelliteStore.use();
}

export function setSatelliteMap(value: boolean) {
  satelliteStore.set(value);
}

export function useCoarsePointer() {
  return useMediaQuery("(pointer: coarse)");
}

function subscribeDarkClass(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  return () => observer.disconnect();
}

export function useDarkMap() {
  return useSyncExternalStore(
    subscribeDarkClass,
    () => document.documentElement.classList.contains("dark"),
    () => false
  );
}

// Padded view bounds, refreshed only when a pan or zoom ends. Also reports when a
// zoom is in flight so bus updates can wait instead of fighting the animation.
export function useViewport(map: MapboxMap, zoomingRef: { current: boolean }) {
  const [view, setView] = useState<ViewBox>(() => viewBoxFromMap(map, 0.4));
  const zoomRef = useRef(map.getZoom());

  useEffect(() => {
    const onStart = () => {
      zoomingRef.current = true;
    };
    const onEnd = () => {
      // A GPS fly fires moveend only after the zoom flag drops. Ignore any
      // earlier one so the cull box does not throw buses away mid-flight.
      if (map.isZooming()) return;
      zoomingRef.current = false;
      const zoom = map.getZoom();
      const raw = viewBoxFromMap(map);
      setView((current) =>
        zoom === zoomRef.current && current.containsBox(raw) ? current : viewBoxFromMap(map, 0.4)
      );
      zoomRef.current = zoom;
    };

    map.on("zoomstart", onStart);
    map.on("zoomend", onEnd);
    map.on("moveend", onEnd);
    map.on("resize", onEnd);
    onEnd();
    return () => {
      map.off("zoomstart", onStart);
      map.off("zoomend", onEnd);
      map.off("moveend", onEnd);
      map.off("resize", onEnd);
      zoomingRef.current = false;
    };
  }, [map, zoomingRef]);

  return view;
}
