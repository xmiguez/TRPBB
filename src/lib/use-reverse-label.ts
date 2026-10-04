"use client";

import { useEffect, type Dispatch, type SetStateAction } from "react";
import { MAP_POINT_LABEL } from "@/components/transit/map/helpers";
import type { TripPlace } from "@/lib/plan-trip";

/**
 * Gives a spot picked on the map a real name (street and number when the building is
 * next to it) as soon as the server answers. The place is usable meanwhile, and keeps
 * the generic label if the lookup fails or the user has already chosen something else.
 */
export function useReverseLabel(
  place: TripPlace | null,
  setPlace: Dispatch<SetStateAction<TripPlace | null>>
) {
  const id = place?.id ?? null;
  const pending = place?.label === MAP_POINT_LABEL && id?.startsWith("point:");
  const lat = place?.lat;
  const lng = place?.lng;

  useEffect(() => {
    if (!pending || id == null || lat == null || lng == null) return;
    const controller = new AbortController();

    fetch(`/api/geocode?lat=${lat}&lng=${lng}`, { signal: controller.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((payload: { label?: string | null } | null) => {
        const label = payload?.label;
        if (!label) return;
        setPlace((current) =>
          current?.id === id && current.label === MAP_POINT_LABEL ? { ...current, label } : current
        );
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, [id, lat, lng, pending, setPlace]);
}
