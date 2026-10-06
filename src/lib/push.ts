"use client";

import { ensureAnonymousUser, browserClient } from "@/lib/supabase/browser";
import { supabaseConfigured, VAPID_PUBLIC_KEY } from "@/lib/supabase/config";

const READY_TIMEOUT_MS = 6_000;

export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    supabaseConfigured() &&
    Boolean(VAPID_PUBLIC_KEY) &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function applicationServerKey(base64Url: string) {
  const padded = base64Url.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(base64Url.length / 4) * 4, "=");
  const raw = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/** Subscribes this browser to Web Push and registers it for the anonymous user. */
export async function subscribeDevice() {
  const supabase = browserClient();
  const userId = await ensureAnonymousUser();
  if (!supabase || !userId) return false;

  // `ready` never settles when no service worker is registered (e.g. in development).
  const registration = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) => window.setTimeout(() => resolve(null), READY_TIMEOUT_MS)),
  ]);
  if (!registration) return false;
  const subscription =
    (await registration.pushManager.getSubscription()) ??
    (await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: applicationServerKey(VAPID_PUBLIC_KEY),
    }));

  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) return false;

  const { error } = await supabase
    .from("push_subscriptions")
    .upsert(
      { user_id: userId, endpoint, p256dh: keys.p256dh, auth_key: keys.auth },
      { onConflict: "user_id,endpoint" }
    );
  return !error;
}

export async function createArrivalWatch(serviceId: string, stopId: string, withinSeconds = 180) {
  const supabase = browserClient();
  const userId = await ensureAnonymousUser();
  if (!supabase || !userId) return null;
  const { data, error } = await supabase
    .from("arrival_watches")
    .insert({ user_id: userId, service_id: serviceId, stop_id: stopId, notify_within_s: withinSeconds })
    .select("id")
    .single();
  return error ? null : (data.id as string);
}

export async function cancelArrivalWatch(watchId: string) {
  const supabase = browserClient();
  if (!supabase) return;
  await supabase.from("arrival_watches").delete().eq("id", watchId);
}

/** Alerts this device already has pending at a stop, as serviceId -> watch id. */
export async function activeWatchesAt(stopId: string) {
  const supabase = browserClient();
  const userId = await ensureAnonymousUser();
  const found: Record<string, string> = {};
  if (!supabase || !userId) return found;
  const { data } = await supabase
    .from("arrival_watches")
    .select("id, service_id")
    .eq("stop_id", stopId)
    .is("done_at", null)
    .gt("expires_at", new Date().toISOString());
  for (const row of data ?? []) found[row.service_id as string] = row.id as string;
  return found;
}
