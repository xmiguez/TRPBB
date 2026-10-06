"use client";

import { Marker } from "react-leaflet";
import { cameraIcon } from "@/components/transit/map/icons";
import type { TrafficCamera } from "@/lib/cameras";

export function CameraLayer({
  cameras,
  selectedId,
  onSelect,
}: {
  cameras: TrafficCamera[];
  selectedId: string | null;
  onSelect: (camera: TrafficCamera) => void;
}) {
  return (
    <>
      {cameras.map((camera) => (
        <Marker
          key={camera.id}
          position={[camera.lat, camera.lng]}
          icon={cameraIcon(camera.id === selectedId)}
          zIndexOffset={700}
          bubblingMouseEvents={false}
          eventHandlers={{ click: () => onSelect(camera) }}
        />
      ))}
    </>
  );
}
