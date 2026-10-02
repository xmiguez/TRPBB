"use client";

import dynamic from "next/dynamic";
import type { TripPlace } from "@/lib/plan-trip";
import type {
  BusLine,
  LiveBus,
  RouteVariant,
  TripMapPath,
  TripMapPin,
} from "@/lib/types";

const RouteMapView = dynamic(
  async () => {
    const { loadLeafletRotate } = await import("@/lib/leaflet-rotate");
    await loadLeafletRotate();
    const { RouteMapView } = await import("@/components/transit/route-map-view");
    return RouteMapView;
  },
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
  isTransitioning?: boolean;
  onSelectLine?: (lineId: string, variantId: string) => void;
  onClearLine?: () => void;
  pickTarget?: "origin" | "destination" | null;
  onPickPlace?: (place: TripPlace) => void;
  onHoldPlace?: (place: TripPlace) => void;
  holdHint?: "origin" | "destination" | null;
  cameraToken?: string;
  updatedAt?: string | null;
};

export function RouteMap(props: RouteMapProps) {
  return <RouteMapView {...props} />;
}
