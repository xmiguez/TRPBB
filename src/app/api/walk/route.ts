import { NextRequest } from "next/server";
import { GEO_BOUNDS } from "@/lib/geocode-address";
import { clientKey, RateLimiter, TtlCache } from "@/lib/server-guards";
import type { Coordinates } from "@/lib/types";
import { MAX_WALK_METERS, parseFootRoute, type WalkRoute } from "@/lib/walk-route";
import { metersBetween } from "@/lib/predict-bus";

const FOOT_ROUTER = "https://routing.openstreetmap.de/routed-foot/route/v1/foot";

const cache = new TtlCache<WalkRoute | null>(6 * 60 * 60_000, 800);
const limiter = new RateLimiter(60, 60_000);
const CACHE_HEADERS = {
  "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
};

function parsePoint(value: string | null): Coordinates | null {
  const [lat, lng] = (value ?? "").split(",").map(Number);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (
    lat < GEO_BOUNDS.minLat ||
    lat > GEO_BOUNDS.maxLat ||
    lng < GEO_BOUNDS.minLng ||
    lng > GEO_BOUNDS.maxLng
  ) {
    return null;
  }
  return { lat, lng };
}

async function fetchRoute(from: Coordinates, to: Coordinates): Promise<WalkRoute | null> {
  const url = new URL(
    `${FOOT_ROUTER}/${from.lng.toFixed(6)},${from.lat.toFixed(6)};${to.lng.toFixed(6)},${to.lat.toFixed(6)}`
  );
  url.searchParams.set("overview", "full");
  url.searchParams.set("geometries", "geojson");

  const response = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "TRPBB/0.1 (planificador Gran Concepcion)" },
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) return null;
  return parseFootRoute(await response.json(), from, to);
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const from = parsePoint(params.get("from"));
  const to = parsePoint(params.get("to"));
  if (!from || !to || metersBetween(from, to) > MAX_WALK_METERS) {
    return Response.json({ route: null });
  }

  const key = `${from.lat.toFixed(5)},${from.lng.toFixed(5)}>${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;
  const cached = cache.get(key);
  if (cached !== undefined) return Response.json({ route: cached }, { headers: CACHE_HEADERS });

  if (!limiter.allow(clientKey(request))) {
    return Response.json({ route: null }, { status: 429, headers: { "Retry-After": "30" } });
  }

  try {
    const route = await fetchRoute(from, to);
    // A failed lookup must not be pinned: the router may just be having a bad minute.
    if (!route) return Response.json({ route: null }, { headers: { "Cache-Control": "no-store" } });
    cache.set(key, route);
    return Response.json({ route }, { headers: CACHE_HEADERS });
  } catch {
    return Response.json({ route: null }, { headers: { "Cache-Control": "no-store" } });
  }
}
