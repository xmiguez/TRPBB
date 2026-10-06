import { parseWeather, type Weather } from "@/lib/weather";
import { TtlCache } from "@/lib/server-guards";

const URL_BASE =
  "https://api.open-meteo.com/v1/forecast?latitude=-36.827&longitude=-73.05" +
  "&current=temperature_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m,is_day" +
  "&hourly=precipitation_probability&forecast_hours=4&timezone=America%2FSantiago";

const cache = new TtlCache<Weather>(10 * 60_000, 1);

export async function GET() {
  const hit = cache.get("now");
  if (hit) {
    return Response.json({ weather: hit }, { headers: { "Cache-Control": "public, s-maxage=600" } });
  }
  try {
    const response = await fetch(URL_BASE, {
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) throw new Error("upstream");
    const weather = parseWeather(await response.json());
    if (!weather) throw new Error("shape");
    cache.set("now", weather);
    return Response.json({ weather }, { headers: { "Cache-Control": "public, s-maxage=600" } });
  } catch {
    return Response.json({ weather: null }, { headers: { "Cache-Control": "no-store" } });
  }
}
