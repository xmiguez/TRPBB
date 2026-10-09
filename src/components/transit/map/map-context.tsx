"use client";

import { createContext, useContext } from "react";
import type { Map as MapboxMap } from "mapbox-gl";

export type MapHandle = {
  map: MapboxMap;
  styleRevision: number;
};

const MapContext = createContext<MapHandle | null>(null);

export const MapProvider = MapContext.Provider;

export function useMap() {
  const ctx = useContext(MapContext);
  if (!ctx) {
    throw new Error("useMap must be used inside MapCanvas");
  }
  return ctx.map;
}

export function useStyleRevision() {
  const ctx = useContext(MapContext);
  if (!ctx) {
    throw new Error("useStyleRevision must be used inside MapCanvas");
  }
  return ctx.styleRevision;
}
