import type { TripPlace } from "@/lib/plan-trip";

const FROM = "desde";
const TO = "hasta";

// "lat,lng,etiqueta": enough to rebuild the place without any lookup.
function encodePlace(place: TripPlace) {
  return `${place.lat.toFixed(5)},${place.lng.toFixed(5)},${place.label}`;
}

function decodePlace(value: string | null): TripPlace | null {
  if (!value) return null;
  const [lat, lng, ...rest] = value.split(",");
  const latitude = Number(lat);
  const longitude = Number(lng);
  const label = rest.join(",").trim();
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !label) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return {
    id: `shared:${latitude.toFixed(5)},${longitude.toFixed(5)}`,
    label: label.slice(0, 120),
    lat: latitude,
    lng: longitude,
  };
}

export function readTripFromSearch(search: string) {
  const params = new URLSearchParams(search);
  const origin = decodePlace(params.get(FROM));
  const destination = decodePlace(params.get(TO));
  return origin || destination ? { origin, destination } : null;
}

/** Returns the URL (path + query) that represents the trip, or the bare path. */
export function tripUrl(
  location: Pick<Location, "pathname" | "search" | "hash">,
  origin: TripPlace | null,
  destination: TripPlace | null
) {
  const params = new URLSearchParams(location.search);
  if (origin) params.set(FROM, encodePlace(origin));
  else params.delete(FROM);
  if (destination) params.set(TO, encodePlace(destination));
  else params.delete(TO);
  const query = params.toString();
  return `${location.pathname}${query ? `?${query}` : ""}${location.hash}`;
}
