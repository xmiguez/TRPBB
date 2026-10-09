"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import mapboxgl, { type StyleSpecification } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { CITY_CENTER, MAPBOX_TOKEN, mapboxStyle } from "@/components/transit/map/constants";
import { applyBasemapTheme, basemapLand, loadThemedBasemap } from "@/components/transit/map/helpers";
import { bindHtmlMarkerZoomPause } from "@/components/transit/map/html-markers";
import { MapProvider } from "@/components/transit/map/map-context";
import { useLatest } from "@/lib/use-latest";
import { cn } from "@/lib/utils";

export function MapCanvas({
  dark,
  className,
  children,
}: {
  dark: boolean;
  className?: string;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const styleRef = useRef(mapboxStyle(dark));
  const [map, setMap] = useState<mapboxgl.Map | null>(null);
  const [styleRevision, setStyleRevision] = useState(0);
  const darkRef = useLatest(dark);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !MAPBOX_TOKEN) return;

    let cancelled = false;
    let instance: mapboxgl.Map | null = null;
    let stopZoomPause: (() => void) | undefined;
    mapboxgl.accessToken = MAPBOX_TOKEN;
    container.style.background = basemapLand(darkRef.current);

    const create = async () => {
      let dark = darkRef.current;
      let style: StyleSpecification | string = mapboxStyle(dark);
      try {
        style = await loadThemedBasemap(dark);
      } catch {
        // Fall back to the hosted style URL; theme is applied on style.load.
      }
      if (cancelled) return;
      if (darkRef.current !== dark) {
        dark = darkRef.current;
        try {
          style = await loadThemedBasemap(dark);
        } catch {
          style = mapboxStyle(dark);
        }
        if (cancelled) return;
      }

      styleRef.current = mapboxStyle(dark);
      instance = new mapboxgl.Map({
        container,
        style,
        center: [CITY_CENTER.lng, CITY_CENTER.lat],
        zoom: 12,
        maxZoom: 20,
        maxPitch: 0,
        projection: "mercator",
        fadeDuration: 0,
        antialias: false,
        renderWorldCopies: false,
        collectResourceTiming: false,
        performanceMetricsCollection: false,
        localIdeographFontFamily: "sans-serif",
        attributionControl: false,
        pitchWithRotate: false,
        dragRotate: false,
        touchPitch: false,
      });
      instance.touchZoomRotate.disableRotation();
      instance.getCanvas().style.visibility = "hidden";
      stopZoomPause = bindHtmlMarkerZoomPause(instance);
      mapRef.current = instance;

      const reveal = () => {
        if (!instance) return;
        applyBasemapTheme(instance, darkRef.current);
        instance.getCanvas().style.visibility = "visible";
      };
      instance.once("style.load", reveal);
      instance.once("load", () => {
        if (instance) setMap(instance);
      });
    };
    void create();

    return () => {
      cancelled = true;
      stopZoomPause?.();
      instance?.remove();
      mapRef.current = null;
      setMap(null);
    };
  }, [darkRef]);

  useEffect(() => {
    const instance = mapRef.current;
    const container = containerRef.current;
    if (container) container.style.background = basemapLand(dark);
    if (!instance) return;
    const wanted = mapboxStyle(dark);
    if (styleRef.current === wanted) {
      if (instance.isStyleLoaded()) applyBasemapTheme(instance, dark);
      return;
    }
    styleRef.current = wanted;
    instance.getCanvas().style.visibility = "hidden";
    let cancelled = false;
    const apply = (style: StyleSpecification | string) => {
      if (cancelled || mapRef.current !== instance) return;
      instance.setStyle(style);
      instance.once("style.load", () => {
        applyBasemapTheme(instance, dark);
        instance.getCanvas().style.visibility = "visible";
        setStyleRevision((revision) => revision + 1);
      });
    };
    void loadThemedBasemap(dark)
      .then(apply)
      .catch(() => apply(wanted));
    return () => {
      cancelled = true;
    };
  }, [dark]);

  const handle = useMemo(
    () => (map ? { map, styleRevision } : null),
    [map, styleRevision]
  );

  if (!MAPBOX_TOKEN) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-muted p-6 pl-[max(1.5rem,calc(var(--sheet-w,0px)+1.5rem))] pb-[max(1.5rem,calc(var(--sheet-h,0px)+1.5rem))] text-center text-sm text-muted-foreground">
        <p>
          Falta <code className="font-mono text-foreground">NEXT_PUBLIC_MAPBOX_TOKEN</code>.
          Crea un token público en{" "}
          <a
            href="https://account.mapbox.com/access-tokens/"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            mapbox.com
          </a>{" "}
          y agrégalo al archivo <code className="font-mono text-foreground">.env</code>.
        </p>
      </div>
    );
  }

  return (
    <div className={cn("absolute inset-0", className)}>
      <div ref={containerRef} className="trpbb-map h-full w-full" />
      {handle ? <MapProvider value={handle}>{children}</MapProvider> : null}
    </div>
  );
}
