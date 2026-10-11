"use client";

import dynamic from "next/dynamic";
import type { UserLocation } from "@/components/transit/map/types";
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
      <div className="flex h-full w-full items-center justify-center text-sm text-muted-foreground">
        Cargando mapa…
      </div>
    ),
  }
);

type RouteMapProps = {
  line: BusLine | null;
  variant: RouteVariant | null;
  extraServiceIds?: string[];
  /** When false, only the stops of the planned or active trip stay on the map. */
  showContextStops?: boolean;
  buses?: LiveBus[];
  tripPaths?: TripMapPath[];
  tripPins?: TripMapPin[];
  onSelectLine?: (lineId: string, variantId: string, plate?: string) => void;
  onClearLine?: () => void;
  pickTarget?: "origin" | "destination" | null;
  /** Bumped when a vehicle starts a plan, so the opening tap is not also used as the destination. */
  pickGuard?: number;
  onPickPlace?: (place: TripPlace) => void;
  onPlanFromVehicle?: (place: TripPlace) => void;
  onCancelPick?: () => void;
  cameraToken?: string;
  /** Keep the current view; used while a guided trip is in progress. */
  freezeView?: boolean;
  focusPlate?: string | null;
  /** Bumped when a line or a bus is chosen, so the map frames that choice again. */
  busFocusToken?: number;
  liveOffline?: boolean;
  stopRequest?: { stop: MapStop; nonce: number } | null;
  /** Changes when the sheet or panel over the map opens or closes, so the route is re-framed. */
  sheetKey?: string;
  /** A stop was tapped on the map. */
  onStopOpen?: () => void;
  onUserLocation?: (location: UserLocation | null) => void;
};

export function RouteMap(props: RouteMapProps) {
  return <RouteMapView {...props} />;
}
