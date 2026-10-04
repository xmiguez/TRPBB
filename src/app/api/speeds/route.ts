import { chileClock } from "@/lib/service-hours";
import { meanOfSegments, type SpeedProfile } from "@/lib/learned-speed";
import { clientKey, RateLimiter, TtlCache } from "@/lib/server-guards";
import { serverClient } from "@/lib/supabase/server";

const MAX_SERVICES = 8;
const MIN_SAMPLES = 8;
const SERVICE_ID = /^[A-Za-z0-9_-]{1,24}$/;

const cache = new TtlCache<Record<string, SpeedProfile>>(300_000, 200);
const limiter = new RateLimiter(60, 60_000);

function dayType(day: number) {
  return day === 0 ? "D" : day === 6 ? "S" : "L";
}

/** Learned speeds and observed frequency for the current hour in Concepcion. */
export async function GET(request: Request) {
  if (!limiter.allow(clientKey(request))) {
    return Response.json({ error: "Demasiadas consultas" }, { status: 429 });
  }

  const ids = (new URL(request.url).searchParams.get("services") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => SERVICE_ID.test(id))
    .slice(0, MAX_SERVICES);
  const { day, minutes } = chileClock(new Date());
  const hour = Math.floor(minutes / 60);
  const type = dayType(day);
  const headers = { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" };
  const empty = { hour, dayType: type, services: {} };

  const supabase = serverClient();
  if (!supabase || ids.length === 0) return Response.json(empty, { headers });

  const key = `${ids.slice().sort().join(",")}|${hour}|${type}`;
  const hit = cache.get(key);
  if (hit) return Response.json({ hour, dayType: type, services: hit }, { headers });

  const [speeds, frequency] = await Promise.all([
    supabase
      .from("segment_speeds")
      .select("service_id, segment, speed_mps")
      .in("service_id", ids)
      .eq("hour", hour)
      .eq("day_type", type)
      .gte("samples", MIN_SAMPLES)
      .limit(5_000),
    supabase
      .from("line_frequency")
      .select("service_id, buses_per_hour, headway_s, days")
      .in("service_id", ids)
      .eq("hour", hour)
      .eq("day_type", type)
      .gte("days", 2),
  ]);
  if (speeds.error || frequency.error) {
    return Response.json(empty, { headers: { "Cache-Control": "no-store" } });
  }

  const services: Record<string, SpeedProfile> = {};
  const profileOf = (id: string) =>
    (services[id] ??= { segments: {}, meanMps: null, headwayS: null, busesPerHour: null });

  for (const row of speeds.data ?? []) {
    profileOf(row.service_id).segments[String(row.segment)] = Math.round(row.speed_mps * 100) / 100;
  }
  for (const row of frequency.data ?? []) {
    const profile = profileOf(row.service_id);
    profile.headwayS = Math.round(row.headway_s);
    profile.busesPerHour = Math.round(row.buses_per_hour * 10) / 10;
  }
  for (const profile of Object.values(services)) profile.meanMps = meanOfSegments(profile.segments);

  cache.set(key, services);
  return Response.json({ hour, dayType: type, services }, { headers });
}
