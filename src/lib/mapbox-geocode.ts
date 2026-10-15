import { GEO_BOUNDS, type ParsedAddress } from "@/lib/geocode-address";
import type { TripPlace } from "@/lib/plan-trip";

const PROXIMITY = "-73.0503,-36.827";

export type MapboxFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    feature_type?: string;
    name?: string;
    full_address?: string;
    coordinates?: { accuracy?: string };
    match_code?: { address_number?: string; street?: string };
    context?: {
      place?: { name?: string };
      locality?: { name?: string };
    };
  };
};

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/'/g, "")
    .toLowerCase();
}

function stripStreet(value: string) {
  return fold(value)
    .replace(/^(calle|avenida|av\.?|pasaje|pje\.?|camino)\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function mentionsStreet(label: string, street: string) {
  const wanted = stripStreet(street);
  if (wanted.length < 3) return false;
  return stripStreet(label).includes(wanted);
}

function hasNumber(label: string, number: string) {
  const escaped = number.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\D)${escaped}(\\D|$)`, "i").test(label);
}

function inBounds(lat: number, lng: number) {
  return (
    lat >= GEO_BOUNDS.minLat &&
    lat <= GEO_BOUNDS.maxLat &&
    lng >= GEO_BOUNDS.minLng &&
    lng <= GEO_BOUNDS.maxLng
  );
}

function communeName(feature: MapboxFeature) {
  const context = feature.properties?.context;
  return context?.place?.name || context?.locality?.name || "";
}

function communeKey(label: string) {
  const parts = label.split(",").map((part) => part.trim()).filter(Boolean);
  return fold(parts[parts.length - 1] ?? "");
}

function rank(place: TripPlace, city: string | null) {
  const communeOk = !city || communeKey(place.label) === fold(city);
  const kind = place.kind === "address" ? 0 : 1;
  const precision = place.precision === "exact" ? 0 : place.precision === "interpolated" ? 1 : 2;
  return (communeOk ? 0 : 20) + kind * 5 + precision;
}

/** Turns a Mapbox Geocoding v6 payload into places inside Gran Concepción. */
export function placesFromMapbox(features: MapboxFeature[], parsed: ParsedAddress): TripPlace[] {
  if (!parsed.street || !parsed.number) return [];

  const places = features.flatMap((feature): TripPlace[] => {
    const [lng, lat] = feature.geometry?.coordinates ?? [];
    const props = feature.properties;
    if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng) || !inBounds(lat, lng)) {
      return [];
    }
    const type = props?.feature_type;
    if (type !== "address" && type !== "street") return [];

    const name = props?.name?.trim() || props?.full_address?.split(",")[0]?.trim() || "";
    const commune = communeName(feature);
    const label = [name, commune].filter(Boolean).join(", ");
    if (!label || !mentionsStreet(`${name} ${props?.full_address ?? ""}`, parsed.street!)) return [];

    if (type === "street") {
      return [
        {
          id: `mbx:street:${lat.toFixed(5)},${lng.toFixed(5)}`,
          label,
          lat,
          lng,
          kind: "street" as const,
          hint: "Calle · sin número exacto",
        } satisfies TripPlace,
      ];
    }

    if (!hasNumber(name, parsed.number!)) return [];
    const matched = props?.match_code?.address_number === "matched";
    const accuracy = props?.coordinates?.accuracy;
    const rooftop = accuracy === "rooftop" || accuracy === "parcel" || accuracy === "point";
    const precision = matched || rooftop ? "exact" : accuracy === "interpolated" ? "interpolated" : "approx";
    return [
      {
        id: `mbx:${lat.toFixed(5)},${lng.toFixed(5)}`,
        label,
        lat,
        lng,
        kind: "address" as const,
        hint: precision === "approx" ? "Ubicación aproximada" : "Dirección",
        precision,
      } satisfies TripPlace,
    ];
  });

  const ranked = places
    .map((place, index) => ({ place, index }))
    .sort((a, b) => rank(a.place, parsed.city) - rank(b.place, parsed.city) || a.index - b.index)
    .map((item) => item.place);

  const hasAddress = ranked.some((place) => place.kind === "address");
  const covered = new Set(
    ranked.filter((place) => place.kind === "address").map((place) => communeKey(place.label))
  );
  return ranked
    .filter((place) => {
      if (place.kind !== "street") return true;
      if (covered.has(communeKey(place.label))) return false;
      if (parsed.city) return communeKey(place.label) === fold(parsed.city);
      return !hasAddress;
    })
    .slice(0, 6);
}

export async function searchMapboxAddress(parsed: ParsedAddress): Promise<TripPlace[]> {
  const token = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;
  if (!token || !parsed.street || !parsed.number) return [];

  const text = parsed.city
    ? `${parsed.street} ${parsed.number}, ${parsed.city}`
    : `${parsed.street} ${parsed.number}`;
  const url = new URL("https://api.mapbox.com/search/geocode/v6/forward");
  url.searchParams.set("q", text);
  url.searchParams.set("country", "cl");
  url.searchParams.set("language", "es");
  url.searchParams.set("limit", "5");
  url.searchParams.set("autocomplete", "false");
  url.searchParams.set("types", "address,street");
  url.searchParams.set("proximity", PROXIMITY);
  url.searchParams.set(
    "bbox",
    `${GEO_BOUNDS.minLng},${GEO_BOUNDS.minLat},${GEO_BOUNDS.maxLng},${GEO_BOUNDS.maxLat}`
  );
  url.searchParams.set("access_token", token);

  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as { features?: MapboxFeature[] };
    return placesFromMapbox(payload.features ?? [], parsed);
  } catch {
    return [];
  }
}
