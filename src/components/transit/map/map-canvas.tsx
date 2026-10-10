"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import mapboxgl, { type StyleSpecification } from "mapbox-gl";
import "mapbox-gl/dist/mapbox-gl.css";
import { CITY_CENTER, MAPBOX_SATELLITE_STYLE, MAPBOX_TOKEN, mapboxStyle } from "@/components/transit/map/constants";
import { applyBasemapTheme, basemapLand, loadThemedBasemap } from "@/components/transit/map/helpers";
import { bindHtmlMarkerZoomPause } from "@/components/transit/map/html-markers";
import { MapProvider } from "@/components/transit/map/map-context";
import { useLatest } from "@/lib/use-latest";
import { cn } from "@/lib/utils";

/** Safari samples this once, on first paint. It must already be the map's land color. */
function paintMapChrome(color: string) {
  const root = document.documentElement;
  root.style.backgroundColor = color;
  root.style.setProperty("--map-land", color);
  document.body.style.backgroundColor = color;
}

export function MapCanvas({
  dark,
  satellite = false,
  className,
  children,
}: {
  dark: boolean;
  satellite?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const styleRef = useRef(mapboxStyle(dark, satellite));
  const [map, setMap] = useState<mapboxgl.Map | null>(null);
  const [styleRevision, setStyleRevision] = useState(0);
  const darkRef = useLatest(dark);
  const satelliteRef = useLatest(satellite);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !MAPBOX_TOKEN) return;

    let cancelled = false;
    let instance: mapboxgl.Map | null = null;
    let stopZoomPause: (() => void) | undefined;
    mapboxgl.accessToken = MAPBOX_TOKEN;
    const land = basemapLand(darkRef.current, satelliteRef.current);
    container.style.background = land;
    paintMapChrome(land);

    const create = async () => {
      let dark = darkRef.current;
      let satellite = satelliteRef.current;
      let style: StyleSpecification | string = satellite
        ? MAPBOX_SATELLITE_STYLE
        : mapboxStyle(dark);
      if (!satellite) {
        try {
          style = await loadThemedBasemap(dark);
        } catch {
          // Fall back to the hosted style URL; theme is applied on style.load.
        }
      }
      if (cancelled) return;
      if (!satellite && (darkRef.current !== dark || satelliteRef.current)) {
        dark = darkRef.current;
        satellite = satelliteRef.current;
        if (satellite) {
          style = MAPBOX_SATELLITE_STYLE;
        } else {
          try {
            style = await loadThemedBasemap(dark);
          } catch {
            style = mapboxStyle(dark);
          }
        }
        if (cancelled) return;
      }

      styleRef.current = mapboxStyle(dark, satellite);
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
        if (!satelliteRef.current) applyBasemapTheme(instance, darkRef.current);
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
  }, [darkRef, satelliteRef]);

  useEffect(() => {
    const instance = mapRef.current;
    const container = containerRef.current;
    const land = basemapLand(dark, satellite);
    if (container) container.style.background = land;
    paintMapChrome(land);
    if (!instance || !container) return;
    const wanted = mapboxStyle(dark, satellite);
    if (styleRef.current === wanted) {
      if (!satellite && instance.isStyleLoaded()) applyBasemapTheme(instance, dark);
      return;
    }
    styleRef.current = wanted;
    instance.getCanvas().style.visibility = "hidden";
    let cancelled = false;
    const apply = (style: StyleSpecification | string) => {
      if (cancelled || mapRef.current !== instance) return;
      instance.setStyle(style, {
        diff: false,
        localFontFamily: undefined,
        localIdeographFontFamily: "sans-serif",
      });
      instance.once("style.load", () => {
        if (!satellite) applyBasemapTheme(instance, dark);
        instance.getCanvas().style.visibility = "visible";
        setStyleRevision((revision) => revision + 1);
      });
    };
    if (satellite) {
      apply(MAPBOX_SATELLITE_STYLE);
      return () => {
        cancelled = true;
      };
    }
    void loadThemedBasemap(dark)
      .then(apply)
      .catch(() => apply(wanted));
    return () => {
      cancelled = true;
    };
  }, [dark, map, satellite]);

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
