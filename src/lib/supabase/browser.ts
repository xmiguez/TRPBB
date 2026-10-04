"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_URL, supabaseConfigured } from "@/lib/supabase/config";

let client: SupabaseClient | null = null;
let session: Promise<string | null> | null = null;

export function browserClient() {
  if (!supabaseConfigured()) return null;
  client ??= createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  return client;
}

/**
 * Signs the device in anonymously the first time a backend feature needs it, so
 * rows can be tied to `auth.uid()` without ever asking for an account.
 * Resolves with the user id, or null when the backend is unavailable.
 */
export function ensureAnonymousUser(): Promise<string | null> {
  const supabase = browserClient();
  if (!supabase) return Promise.resolve(null);
  session ??= (async () => {
    try {
      const existing = await supabase.auth.getSession();
      if (existing.data.session) return existing.data.session.user.id;
      const created = await supabase.auth.signInAnonymously();
      return created.data.user?.id ?? null;
    } catch {
      return null;
    }
  })().then((id) => {
    if (!id) session = null;
    return id;
  });
  return session;
}
