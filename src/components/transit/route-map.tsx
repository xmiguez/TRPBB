"use client";

import dynamic from "next/dynamic";
import type { MapStop } from "@/lib/map-stops";
import type { TripPlace } from "@/lib/plan-trip";
import type {
  BusLine,
  LiveBus,
  RouteVariant,
  TripMapPath,
  TripMapPin,
} from "@/lib/types";

const RouteMapView = dynamic(
  () =>
    import("@/components/transit/route-map-view").then(
      (module) => module.RouteMapView
    ),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center bg-muted text-sm text-muted-foreground">
        Cargando mapa…
      </div>
    ),
  }
);

type RouteMapProps = {
  line: BusLine | null;
  variant: RouteVariant | null;
  buses?: LiveBus[];
  tripPaths?: TripMapPath[];
  tripPins?: TripMapPin[];
  onSelectLine?: (lineId: string, variantId: string, plate?: string) => void;
  onClearLine?: () => void;
  pickTarget?: "origin" | "destination" | null;
  onPickPlace?: (place: TripPlace) => void;
  onCancelPick?: () => void;
  onHoldPlace?: (place: TripPlace) => void;
  holdHint?: "origin" | "destination" | null;
  cameraToken?: string;
  focusPlate?: string | null;
  liveOffline?: boolean;
  stopRequest?: { stop: MapStop; nonce: number } | null;
  /** Changes when the sheet or panel over the map opens or closes, so the route is re-framed. */
  sheetKey?: string;
  /** A stop was tapped on the map. */
  onStopOpen?: () => void;
};

export function RouteMap(props: RouteMapProps) {
  return <RouteMapView {...props} />;
}
