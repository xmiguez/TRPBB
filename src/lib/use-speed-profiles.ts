"use client";

import { useEffect, useState } from "react";
import type { SpeedProfile } from "@/lib/learned-speed";

const TTL_MS = 15 * 60_000;
const CHUNK = 8;

const cache = new Map<string, { profile: SpeedProfile | null; at: number }>();
const pending = new Map<string, Promise<void>>();

async function fetchChunk(ids: string[]) {
  try {
    const response = await fetch(`/api/speeds?services=${encodeURIComponent(ids.join(","))}`);
    if (!response.ok) throw new Error("speeds");
    const payload = (await response.json()) as { services?: Record<string, SpeedProfile> };
    const now = Date.now();
    for (const id of ids) cache.set(id, { profile: payload.services?.[id] ?? null, at: now });
  } catch {
    // Not cached: the next call retries. Callers fall back to the default speed.
  }
}

/** Learned profiles for the given services; services without data are omitted. */
export async function loadSpeedProfiles(serviceIds: string[]) {
  const now = Date.now();
  const missing = [
    ...new Set(serviceIds.filter((id) => !cache.has(id) || now - (cache.get(id)?.at ?? 0) > TTL_MS)),
  ];
  const waits: Promise<void>[] = [];
  for (let start = 0; start < missing.length; start += CHUNK) {
    const ids = missing.slice(start, start + CHUNK);
    const key = ids.join(",");
    let request = pending.get(key);
    if (!request) {
      request = fetchChunk(ids).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    waits.push(request);
  }
  await Promise.all(waits);

  const profiles: Record<string, SpeedProfile> = {};
  for (const id of serviceIds) {
    const profile = cache.get(id)?.profile;
    if (profile) profiles[id] = profile;
  }
  return profiles;
}

const NONE: Record<string, SpeedProfile> = {};

export function useSpeedProfiles(serviceIds: string[]) {
  const [profiles, setProfiles] = useState<Record<string, SpeedProfile>>(NONE);
  const key = serviceIds.join("|");

  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    void loadSpeedProfiles(key.split("|")).then((next) => {
      if (!cancelled) setProfiles(next);
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return key ? profiles : NONE;
}
