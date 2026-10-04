import { NextRequest } from "next/server";
import {
  GEO_BOUNDS,
  geocodeStreetNumber,
  guessAddressFromStreets,
  parseChileanAddress,
} from "@/lib/geocode-address";
import type { TripPlace } from "@/lib/plan-trip";
import { clientKey, RateLimiter, SerialThrottle, TtlCache } from "@/lib/server-guards";

type NominatimPlace = {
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

function placeLabel(item: NominatimPlace) {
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

function inBounds(lat: number, lng: number) {
  return (
    lat >= GEO_BOUNDS.minLat &&
    lat <= GEO_BOUNDS.maxLat &&
    lng >= GEO_BOUNDS.minLng &&
    lng <= GEO_BOUNDS.maxLng
  );
}

const cache = new TtlCache<TripPlace[]>(10 * 60_000, 400);
const limiter = new RateLimiter(40, 60_000);
// Nominatim's usage policy allows at most one request per second.
const nominatimGate = new SerialThrottle(1_100);
const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600",
};

async function searchNominatim(query: string): Promise<TripPlace[]> {
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "8");
  url.searchParams.set("countrycodes", "cl");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "es");
  url.searchParams.set(
    "viewbox",
    `${GEO_BOUNDS.minLng},${GEO_BOUNDS.maxLat},${GEO_BOUNDS.maxLng},${GEO_BOUNDS.minLat}`
  );
  url.searchParams.set("bounded", "0");

  const response = await nominatimGate.run(() =>
    fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "TRPBB/0.1 (planificador Gran Concepcion)",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(6_000),
    })
  );
  if (!response.ok) return [];

  const payload = (await response.json()) as NominatimPlace[];
  const seen = new Set<string>();
  return payload.flatMap((item) => {
    const lat = Number(item.lat);
    const lng = Number(item.lon);
    const label = placeLabel(item);
    const key = label.toLowerCase();
    const id = `place:${item.place_id ?? label}:${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (!label || seen.has(id) || seen.has(key) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return [];
    }
    if (!inBounds(lat, lng)) return [];
    seen.add(key);
    seen.add(id);
    const numbered = Boolean(item.address?.house_number);
    const road = item.addresstype === "road" || item.class === "highway";
    return [
      {
        id,
        label,
        lat,
        lng,
        kind: numbered ? "address" : road ? "street" : "place",
        hint: numbered ? "Dirección" : road ? "Calle" : "Lugar",
      } satisfies TripPlace,
    ];
  });
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (query.length < 3 || query.length > 120) {
    return Response.json({ places: [] });
  }

  const cacheKey = query.toLowerCase().replace(/\s+/g, " ");
  const cached = cache.get(cacheKey);
  if (cached) return Response.json({ places: cached }, { headers: CACHE_HEADERS });

  if (!limiter.allow(clientKey(request))) {
    return Response.json(
      { places: [], error: "Demasiadas búsquedas, espera un momento" },
      { status: 429, headers: { "Retry-After": "30" } }
    );
  }

  try {
    const parsed = parseChileanAddress(query);
    const overpass =
      parsed.street && parsed.number
        ? Promise.race([
            geocodeStreetNumber(parsed),
            new Promise<TripPlace[]>((resolve) => {
              setTimeout(() => resolve([]), 6_000);
            }),
          ])
        : Promise.resolve([]);

    const city = parsed.city ?? "Concepción";
    const nominatimQuery =
      parsed.street && parsed.number
        ? `${parsed.street}, ${city}, Chile`
        : parsed.city
          ? `${query}, Chile`
          : `${query}, Concepción, Chile`;

    const [exact, named] = await Promise.all([overpass, searchNominatim(nominatimQuery)]);
    const guessed =
      parsed.street && parsed.number
        ? exact[0] ??
          guessAddressFromStreets(
            named.filter((place) => place.kind !== "address"),
            parsed
          )
        : null;

    const places = guessed
      ? [guessed, ...named.filter((place) => place.kind !== "street")]
      : named;

    const result = places.slice(0, 8);
    // A guess made without house-number data usually means the Overpass mirrors
    // failed; do not pin it in any cache so the next search can do better.
    const degraded = Boolean(parsed.street && parsed.number && exact.length === 0);
    if (degraded) {
      return Response.json({ places: result }, { headers: { "Cache-Control": "no-store" } });
    }
    if (result.length > 0) cache.set(cacheKey, result);
    return Response.json({ places: result }, { headers: CACHE_HEADERS });
  } catch {
    return Response.json({ places: [] });
  }
}
