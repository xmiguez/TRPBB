"use client";

import { memo, useMemo } from "react";
import { DomEvent, type LatLngExpression, type LeafletMouseEvent } from "leaflet";
import { Polyline } from "react-leaflet";
import { readableRouteColor } from "@/components/transit/map/helpers";

function RouteLine({
  positions,
  color,
  dark,
  walk = false,
}: {
  positions: LatLngExpression[];
  color: string;
  dark: boolean;
  walk?: boolean;
}) {
  const stroke = readableRouteColor(color, dark);
  const keepRoute = useMemo(
    () => ({
      click: (event: LeafletMouseEvent) => {
        DomEvent.stopPropagation(event);
      },
    }),
    []
  );
  const halo = useMemo(
    () => ({
      color: dark ? "#f4f4f5" : "#ffffff",
      weight: 4.5,
      opacity: dark ? 0.22 : 0.45,
      lineJoin: "round" as const,
      lineCap: "round" as const,
    }),
    [dark]
  );
  const line = useMemo(
    () => ({
      color: stroke,
      weight: walk ? 3.5 : 2.5,
      opacity: walk ? 0.95 : 0.82,
      dashArray: walk ? "1 8" : undefined,
      lineJoin: "round" as const,
      lineCap: "round" as const,
    }),
    [stroke, walk]
  );
  return (
    <>
      <Polyline positions={positions} pathOptions={halo} eventHandlers={keepRoute} />
      <Polyline positions={positions} pathOptions={line} eventHandlers={keepRoute} />
    </>
  );
}

export const MemoRouteLine = memo(RouteLine);
