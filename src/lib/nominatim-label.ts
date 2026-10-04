import { metersBetween } from "@/lib/predict-bus";

export type NominatimPlace = {
  place_id?: number;
  class?: string;
  type?: string;
  addresstype?: string;
  display_name?: string;
  lat?: string;
  lon?: string;
  address?: {
    house_number?: string;
    road?: string;
    neighbourhood?: string;
    suburb?: string;
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
  };
};

export function placeLabel(item: NominatimPlace) {
  const address = item.address ?? {};
  const commune = address.city || address.town || address.municipality || "";
  const street = [address.road, address.house_number].filter(Boolean).join(" ");
  const area = address.neighbourhood || address.suburb || address.village || "";
  const name = street || area || item.display_name?.split(",")[0]?.trim() || "";
  const parts = [name];
  if (area && street && area.toLowerCase() !== name.toLowerCase()) parts.push(area);
  if (commune && !parts.some((part) => part.toLowerCase() === commune.toLowerCase())) {
    parts.push(commune);
  }
  return parts.filter(Boolean).join(", ");
}

/** A house number only describes the spot if the building is really next to it. */
export const HOUSE_NUMBER_MAX_M = 35;

/**
 * Name for a point picked on the map from a Nominatim reverse result, or null when
 * it does not know the street. Far-away buildings contribute their street, not their number.
 */
export function reverseLabel(item: NominatimPlace, point: { lat: number; lng: number }) {
  const found = { lat: Number(item.lat), lng: Number(item.lon) };
  const address = item.address ?? {};
  if (!address.road && !address.neighbourhood && !address.suburb) return null;

  const near =
    Number.isFinite(found.lat) &&
    Number.isFinite(found.lng) &&
    metersBetween(point, found) <= HOUSE_NUMBER_MAX_M;
  const trimmed = near ? address : { ...address, house_number: undefined };
  return placeLabel({ ...item, address: trimmed }) || null;
}
