import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Map as LeafletMap } from "leaflet";
import { useMediaQuery } from "@/lib/use-media-query";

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
export function useViewport(map: LeafletMap, zoomingRef: { current: boolean }) {
  const [view, setView] = useState(() => map.getBounds().pad(0.4));
  const zoomRef = useRef(map.getZoom());

  useEffect(() => {
    const onStart = () => {
      zoomingRef.current = true;
    };
    const onEnd = () => {
      zoomingRef.current = false;
      const zoom = map.getZoom();
      const bounds = map.getBounds();
      setView((current) =>
        zoom === zoomRef.current && current.contains(bounds) ? current : bounds.pad(0.4)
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
