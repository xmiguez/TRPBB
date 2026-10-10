import { timingSafeEqual } from "node:crypto";
import { fleetPayload } from "@/lib/fleet-snapshot";
import { selectPositionRows } from "@/lib/fleet-history";
import { locateOnPath } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";
import { serverClient } from "@/lib/supabase/server";
import type { LiveBus } from "@/lib/types";

export const maxDuration = 60;

const OFF_PATH_M = 120;
const INSERT_CHUNK = 500;
const lastStored = new Map<string, { seenAt: string; at: number }>();

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const left = Buffer.from(given);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function locate(serviceId: string, bus: LiveBus) {
  const path = pathIndexForService(serviceId);
  if (!path) return null;
  const found = locateOnPath(path, bus);
  return found.dist <= OFF_PATH_M ? found.along : null;
}

async function storePositions(buses: LiveBus[]) {
  const supabase = serverClient();
  if (!supabase) return 0;
  const rows = selectPositionRows(buses, Date.now(), lastStored, locate);
  let stored = 0;
  for (let start = 0; start < rows.length; start += INSERT_CHUNK) {
    const { error } = await supabase
      .from("fleet_positions")
      .upsert(rows.slice(start, start + INSERT_CHUNK), {
        onConflict: "plate,seen_at",
        ignoreDuplicates: true,
      });
    if (error) throw new Error(`positions: ${error.message}`);
    stored += Math.min(INSERT_CHUNK, rows.length - start);
  }
  return stored;
}

/** Called by pg_cron through pg_net every 30 s (see supabase/cron.sql). */
export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "No autorizado" }, { status: 401 });
  if (!serverClient()) return Response.json({ error: "Supabase no configurado" }, { status: 503 });

  try {
    const fleet = await fleetPayload();
    const stored = await storePositions(fleet.buses);
    return Response.json(
      { buses: fleet.buses.length, stored },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "error";
    return Response.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
