import { timingSafeEqual } from "node:crypto";
import webpush from "web-push";
import { fleetPayload } from "@/lib/fleet-snapshot";
import { selectPositionRows } from "@/lib/fleet-history";
import { locateOnPath } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";
import { serverClient } from "@/lib/supabase/server";
import { dueAlerts, type ArrivalWatch } from "@/lib/watch-alerts";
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

let vapidReady = false;
function pushReady() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!publicKey || !privateKey || !subject) return false;
  if (!vapidReady) {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    vapidReady = true;
  }
  return true;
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

async function sendAlerts(buses: LiveBus[]) {
  const supabase = serverClient();
  if (!supabase || !pushReady()) return { checked: 0, sent: 0 };

  const { data: watches, error } = await supabase
    .from("arrival_watches")
    .select("id, user_id, service_id, stop_id, notify_within_s")
    .is("done_at", null)
    .gt("expires_at", new Date().toISOString())
    .limit(2_000);
  if (error) throw new Error(`watches: ${error.message}`);
  if (!watches || watches.length === 0) return { checked: 0, sent: 0 };

  const byService = new Map<string, LiveBus[]>();
  for (const bus of buses) {
    if (!bus.code) continue;
    const key = `${bus.code}-${bus.direction}`;
    const list = byService.get(key) ?? [];
    list.push(bus);
    byService.set(key, list);
  }

  const due = dueAlerts(watches as ArrivalWatch[], (serviceId) => byService.get(serviceId) ?? []);
  if (due.length === 0) return { checked: watches.length, sent: 0 };

  const userIds = [...new Set(due.map((alert) => alert.watch.user_id))];
  const { data: subscriptions, error: subError } = await supabase
    .from("push_subscriptions")
    .select("id, user_id, endpoint, p256dh, auth_key")
    .in("user_id", userIds);
  if (subError) throw new Error(`subscriptions: ${subError.message}`);

  let sent = 0;
  const expired: string[] = [];
  for (const alert of due) {
    const targets = (subscriptions ?? []).filter((item) => item.user_id === alert.watch.user_id);
    const payload = JSON.stringify({ title: alert.title, body: alert.body, url: alert.url, tag: alert.watch.id });
    for (const target of targets) {
      try {
        await webpush.sendNotification(
          { endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth_key } },
          payload,
          { TTL: 120, urgency: "high" }
        );
        sent += 1;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) expired.push(target.id);
      }
    }
  }

  await supabase
    .from("arrival_watches")
    .update({ done_at: new Date().toISOString() })
    .in("id", due.map((alert) => alert.watch.id));
  if (expired.length > 0) await supabase.from("push_subscriptions").delete().in("id", expired);

  return { checked: watches.length, sent };
}

/** Called by pg_cron through pg_net every 30 s (see supabase/cron.sql). */
export async function POST(request: Request) {
  if (!authorized(request)) return Response.json({ error: "No autorizado" }, { status: 401 });
  if (!serverClient()) return Response.json({ error: "Supabase no configurado" }, { status: 503 });

  try {
    const fleet = await fleetPayload();
    const stored = await storePositions(fleet.buses);
    const alerts = await sendAlerts(fleet.buses);
    return Response.json(
      { buses: fleet.buses.length, stored, alerts },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "error";
    return Response.json({ error: message }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
}
