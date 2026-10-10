"use client";

import { createLocalStore } from "@/lib/local-store";
import type { TripPlace } from "@/lib/plan-trip";

export type SavedSlot = "casa" | "trabajo";
export const SLOT_LABEL: Record<SavedSlot, string> = { casa: "Casa", trabajo: "Trabajo" };

export const savedPlacesStore = createLocalStore<Partial<Record<SavedSlot, TripPlace>>>(
  "trpbb:saved-places",
  {}
);
export const favoriteLinesStore = createLocalStore<string[]>("trpbb:favorite-lines", []);

function plain(place: TripPlace): TripPlace {
  return { id: place.id, label: place.label, lat: place.lat, lng: place.lng, kind: place.kind };
}

export function setSavedPlace(slot: SavedSlot, place: TripPlace | null) {
  const current = { ...savedPlacesStore.get() };
  if (place) current[slot] = plain(place);
  else delete current[slot];
  savedPlacesStore.set(current);
}

export function toggleFavoriteLine(lineId: string) {
  const current = favoriteLinesStore.get();
  favoriteLinesStore.set(
    current.includes(lineId) ? current.filter((id) => id !== lineId) : [...current, lineId]
  );
}
