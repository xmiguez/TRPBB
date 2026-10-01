import { NextRequest } from "next/server";

const MIN_LAT = -37.28;
const MAX_LAT = -36.42;
const MIN_LNG = -73.28;
const MAX_LNG = -72.65;

type NominatimPlace = {
  place_id?: number;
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

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  if (query.length < 3 || query.length > 80) {
    return Response.json({ places: [] });
  }

  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "8");
  url.searchParams.set("countrycodes", "cl");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("accept-language", "es");
  url.searchParams.set("viewbox", `${MIN_LNG},${MAX_LAT},${MAX_LNG},${MIN_LAT}`);
  url.searchParams.set("bounded", "0");

  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "ConcepcionTransit/0.1 (planificador local)",
      },
      cache: "no-store",
    });
    if (!response.ok) return Response.json({ places: [] });

    const payload = (await response.json()) as NominatimPlace[];

    const seen = new Set<string>();
    const places = payload.flatMap((item) => {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      const label = placeLabel(item);
      const key = label.toLowerCase();
      if (!label || seen.has(key) || !Number.isFinite(lat) || !Number.isFinite(lng)) return [];
      if (lat < MIN_LAT || lat > MAX_LAT || lng < MIN_LNG || lng > MAX_LNG) return [];
      seen.add(key);
      return [{ id: `place:${item.place_id ?? label}`, label, lat, lng }];
    });

    return Response.json({ places }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ places: [] });
  }
}
