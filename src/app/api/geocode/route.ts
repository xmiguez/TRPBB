import { NextRequest } from "next/server";
import {
  GEO_BOUNDS,
  geocodeStreetNumber,
  guessAddressFromStreets,
  parseChileanAddress,
} from "@/lib/geocode-address";
import { placeLabel, reverseLabel, type NominatimPlace } from "@/lib/nominatim-label";
import type { TripPlace } from "@/lib/plan-trip";
import { searchMapboxAddress } from "@/lib/mapbox-geocode";
import { mergePlaces, nominatimPoi, photonPlace, type PhotonFeature } from "@/lib/place-search";
import { clientKey, RateLimiter, SerialThrottle, TtlCache } from "@/lib/server-guards";

function addressRank(place: TripPlace) {
  if (place.precision === "exact" && place.id.startsWith("addr:")) return 0;
  if (place.precision === "exact") return 1;
  if (place.precision === "interpolated") return 2;
  if (place.kind === "address") return 3;
  return 4;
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

async function searchPhoton(query: string): Promise<TripPlace[]> {
  const url = new URL("https://photon.komoot.io/api/");
  url.searchParams.set("q", query);
  url.searchParams.set("limit", "10");
  url.searchParams.set("lat", "-36.827");
  url.searchParams.set("lon", "-73.0503");
  url.searchParams.set("location_bias_scale", "0.4");
  url.searchParams.set(
    "bbox",
    `${GEO_BOUNDS.minLng},${GEO_BOUNDS.minLat},${GEO_BOUNDS.maxLng},${GEO_BOUNDS.maxLat}`
  );
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "TRPBB/0.1 (planificador Gran Concepcion)" },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return [];
    const payload = (await response.json()) as { features?: PhotonFeature[] };
    return (payload.features ?? []).flatMap((feature) => {
      const place = photonPlace(feature);
      return place && inBounds(place.lat, place.lng) ? [place] : [];
    });
  } catch {
    return [];
  }
}

async function searchNominatim(query: string, bounded = false): Promise<TripPlace[]> {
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
  url.searchParams.set("bounded", bounded ? "1" : "0");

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
    const poi = nominatimPoi(item);
    if (poi) {
      if (seen.has(poi.id) || !inBounds(poi.lat, poi.lng)) return [];
      seen.add(poi.id);
      return [poi];
    }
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
        precision: numbered ? "exact" : undefined,
      } satisfies TripPlace,
    ];
  });
}

const reverseCache = new TtlCache<string | null>(30 * 60_000, 600);

async function reverseNominatim(lat: number, lng: number): Promise<string | null> {
  const url = new URL("https://nominatim.openstreetmap.org/reverse");
  url.searchParams.set("lat", String(lat));
  url.searchParams.set("lon", String(lng));
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("zoom", "18");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "es");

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
  if (!response.ok) return null;
  return reverseLabel((await response.json()) as NominatimPlace, { lat, lng });
}

async function handleReverse(request: NextRequest, lat: number, lng: number) {
  if (!inBounds(lat, lng)) return Response.json({ label: null });

  // ~11 m cells: neighbouring taps share an answer without mixing up different streets.
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = reverseCache.get(key);
  if (cached !== undefined) return Response.json({ label: cached }, { headers: CACHE_HEADERS });

  if (!limiter.allow(clientKey(request))) {
    return Response.json({ label: null }, { status: 429, headers: { "Retry-After": "30" } });
  }
  try {
    const label = await reverseNominatim(lat, lng);
    reverseCache.set(key, label);
    return Response.json({ label }, { headers: CACHE_HEADERS });
  } catch {
    return Response.json({ label: null });
  }
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  if (params.has("lat") && params.has("lng")) {
    const lat = Number(params.get("lat"));
    const lng = Number(params.get("lng"));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Response.json({ label: null });
    return handleReverse(request, lat, lng);
  }

  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (query.length < 3 || query.length > 120) {
    return Response.json({ places: [] });
  }

  const parsedEarly = parseChileanAddress(query);
  const addressQuery = Boolean(parsedEarly.street && parsedEarly.number);
  const cacheKey = query.toLowerCase().replace(/\s+/g, " ");
  const cached = addressQuery ? undefined : cache.get(cacheKey);
  if (cached) return Response.json({ places: cached }, { headers: CACHE_HEADERS });

  if (!limiter.allow(clientKey(request))) {
    return Response.json(
      { places: [], error: "Demasiadas búsquedas, espera un momento" },
      { status: 429, headers: { "Retry-After": "30" } }
    );
  }

  try {
    const parsed = parseChileanAddress(query);
    const isAddress = Boolean(parsed.street && parsed.number);
    if (isAddress) {
      const fromMapbox = await searchMapboxAddress(parsed);
      if (fromMapbox.length > 0) {
        return Response.json(
          { places: fromMapbox },
          { headers: { "Cache-Control": "no-store" } }
        );
      }
    }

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
        ? `${parsed.street} ${parsed.number}, ${city}, Chile`
        : parsed.city
          ? `${query}, Chile`
          : `${query}, Concepción, Chile`;

    const [exact, named, photon] = await Promise.all([
      overpass,
      searchNominatim(isAddress ? nominatimQuery : query, !isAddress),
      isAddress ? Promise.resolve<TripPlace[]>([]) : searchPhoton(query),
    ]);
    const rankedAddress = [...exact, ...named.filter((place) => place.kind === "address")].sort(
      (left, right) => addressRank(left) - addressRank(right)
    )[0];
    const guessed =
      parsed.street && parsed.number
        ? rankedAddress ??
          guessAddressFromStreets(
            named.filter((place) => place.kind !== "address"),
            parsed
          )
        : null;

    const places = guessed
      ? [guessed, ...named.filter((place) => place.kind !== "street" && place.id !== guessed.id)]
      : isAddress
        ? named
        : mergePlaces([photon, named], query);

    const result = places.slice(0, isAddress ? 8 : 10);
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
