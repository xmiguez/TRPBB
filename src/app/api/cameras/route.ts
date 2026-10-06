import { GEO_BOUNDS } from "@/lib/geocode-address";
import { CAMERAS, type TrafficCamera } from "@/lib/cameras";
import { TtlCache } from "@/lib/server-guards";

const WINDY = "https://api.windy.com/webcams/api/v3/webcams";
// Windy image links expire after 10 minutes on the free plan, so refresh well before.
const cache = new TtlCache<TrafficCamera[]>(4 * 60_000, 2);

type WindyWebcam = {
  webcamId?: number | string;
  title?: string;
  location?: { latitude?: number; longitude?: number };
  images?: { current?: { preview?: string; thumbnail?: string } };
  urls?: { detail?: string };
};

function inArea(lat: number, lng: number) {
  return (
    lat >= GEO_BOUNDS.minLat &&
    lat <= GEO_BOUNDS.maxLat &&
    lng >= GEO_BOUNDS.minLng &&
    lng <= GEO_BOUNDS.maxLng
  );
}

async function fetchWindy(key: string): Promise<TrafficCamera[]> {
  const url = new URL(WINDY);
  url.searchParams.set("nearby", "-36.83,-73.05,25");
  url.searchParams.set("include", "images,location,urls");
  url.searchParams.set("limit", "50");
  url.searchParams.set("lang", "es");

  const response = await fetch(url, {
    headers: { "x-windy-api-key": key, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(6_000),
  });
  if (!response.ok) return [];
  const data = (await response.json()) as { webcams?: WindyWebcam[] };

  const cameras: TrafficCamera[] = [];
  for (const item of data.webcams ?? []) {
    const lat = item.location?.latitude;
    const lng = item.location?.longitude;
    const image = item.images?.current?.preview ?? item.images?.current?.thumbnail;
    if (item.webcamId == null || !image || typeof lat !== "number" || typeof lng !== "number") {
      continue;
    }
    if (!inArea(lat, lng)) continue;
    cameras.push({
      id: `windy-${item.webcamId}`,
      name: item.title ?? "Cámara",
      lat,
      lng,
      imageUrl: image,
      refreshSeconds: 120,
      source: "Windy Webcams",
      pageUrl: item.urls?.detail,
      signed: true,
    });
  }
  return cameras;
}

export async function GET() {
  const key = process.env.WINDY_API_KEY;
  let external = cache.get("windy");
  if (!external && key) {
    try {
      external = await fetchWindy(key);
      if (external.length > 0) cache.set("windy", external);
    } catch {
      external = [];
    }
  }
  return Response.json(
    { cameras: [...CAMERAS, ...(external ?? [])], windy: Boolean(key) },
    { headers: { "Cache-Control": "public, s-maxage=240, stale-while-revalidate=60" } }
  );
}
