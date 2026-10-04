import { fetchRouteMachines } from "@/lib/live-machines";
import { BUS_LINES } from "@/lib/routes";
import { clientKey, RateLimiter, TtlCache } from "@/lib/server-guards";
import { serverClient } from "@/lib/supabase/server";

type Health = {
  ok: boolean;
  checkedAt: string;
  upstream: { ok: boolean; ms: number; buses: number | null };
  /** Present only when Supabase is configured: how fresh the stored history is. */
  history?: { ok: boolean; ageSeconds: number | null };
  lines: number;
};

const HISTORY_MAX_AGE_S = 120;

async function historyFreshness() {
  const supabase = serverClient();
  if (!supabase) return undefined;
  try {
    const { data, error } = await supabase
      .from("fleet_positions")
      .select("recorded_at")
      .order("recorded_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return { ok: false, ageSeconds: null };
    if (!data) return { ok: false, ageSeconds: null };
    const age = Math.round((Date.now() - Date.parse(data.recorded_at)) / 1000);
    return { ok: age <= HISTORY_MAX_AGE_S, ageSeconds: age };
  } catch {
    return { ok: false, ageSeconds: null };
  }
}

const cache = new TtlCache<Health>(15_000, 1);
const limiter = new RateLimiter(30, 60_000);

// A busy trunk line is the best canary: it should almost always have buses reporting.
const PROBE = BUS_LINES.find((line) => line.code === "10A") ?? BUS_LINES[0];

async function probe(): Promise<Health> {
  const started = Date.now();
  let buses: number | null = null;
  let ok = false;
  try {
    buses = (await fetchRouteMachines(PROBE.code, "I")).length;
    ok = true;
  } catch {
    ok = false;
  }
  const history = await historyFreshness();
  return {
    ok: ok && (history?.ok ?? true),
    checkedAt: new Date().toISOString(),
    upstream: { ok, ms: Date.now() - started, buses },
    history,
    lines: BUS_LINES.length,
  };
}

/** For uptime monitors: 200 when the live-bus source answers, 503 when it does not. */
export async function GET(request: Request) {
  if (!limiter.allow(clientKey(request))) {
    return Response.json({ error: "Demasiadas consultas" }, { status: 429 });
  }
  const health = cache.get("health") ?? (await probe());
  cache.set("health", health);
  return Response.json(health, {
    status: health.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
