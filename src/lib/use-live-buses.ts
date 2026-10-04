"use client";

import { useEffect, useState } from "react";
import type { LiveBus, LiveBusStatus } from "@/lib/types";

const REFRESH_MS = 3_000;
const FLEET_REFRESH_MS = 4_000;
const HOLD_MS = 240_000;

type HeldBus = {
  bus: LiveBus;
  lastSeen: number;
};

const holds = new Map<string, Map<string, HeldBus>>();
const NO_BUSES: LiveBus[] = [];

function holdFor(key: string) {
  let hold = holds.get(key);
  if (!hold) {
    hold = new Map();
    holds.set(key, hold);
  }
  return hold;
}

function uniqueBuses(incoming: LiveBus[]) {
  const seen = new Set<string>();
  return incoming.filter((bus) => {
    if (seen.has(bus.plate)) return false;
    seen.add(bus.plate);
    return true;
  });
}

function mergeHeld(hold: Map<string, HeldBus>, incoming: LiveBus[]) {
  if (incoming.length === 0) {
    return [...hold.values()].map((item) => item.bus);
  }

  const now = Date.now();
  for (const bus of incoming) {
    hold.set(bus.plate, { bus, lastSeen: now });
  }
  for (const [plate, item] of hold) {
    if (now - item.lastSeen > HOLD_MS) hold.delete(plate);
  }
  return [...hold.values()].map((item) => item.bus);
}

async function fetchDirection(route: string, direction: "I" | "R") {
  try {
    const response = await fetch(
      `/api/live?route=${encodeURIComponent(route)}&direction=${direction}`,
      { cache: "no-store" }
    );
    if (!response.ok) return null;
    const payload = (await response.json()) as { buses?: LiveBus[] };
    return payload.buses ?? [];
  } catch {
    return null;
  }
}

export function useLiveBuses(
  route: string | null,
  direction: "I" | "R" | "both" | null
) {
  const [buses, setBuses] = useState<LiveBus[]>([]);
  const [status, setStatus] = useState<LiveBusStatus>("idle");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  const active = Boolean(route && direction);

  useEffect(() => {
    if (!route || !direction) return;

    const hold = holdFor(`${route}:${direction}`);
    let cancelled = false;
    let seq = 0;

    const load = async (initial: boolean) => {
      const mine = ++seq;
      if (initial) setStatus("loading");
      const directions = direction === "both" ? (["I", "R"] as const) : [direction];
      const groups = await Promise.all(directions.map((item) => fetchDirection(route, item)));
      if (cancelled || mine !== seq) return;

      const failed = groups.every((group) => group == null);
      setOffline(failed);
      const incoming = uniqueBuses(groups.flatMap((group) => group ?? []));
      if (failed && hold.size === 0) {
        setStatus(initial ? "error" : "live");
        return;
      }
      if (failed || incoming.length === 0) {
        if (hold.size > 0) {
          setBuses([...hold.values()].map((item) => item.bus));
          setStatus("live");
        }
        return;
      }

      setBuses(mergeHeld(hold, incoming));
      setUpdatedAt(new Date().toISOString());
      setStatus("live");
    };

    void load(true);
    const timer = window.setInterval(() => {
      void load(false);
    }, REFRESH_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [route, direction]);

  if (!active) {
    return { buses: NO_BUSES, status: "idle" as LiveBusStatus, updatedAt: null, offline: false };
  }
  return { buses, status, updatedAt, offline };
}

export function useAllLiveBuses(enabled: boolean) {
  const [buses, setBuses] = useState<LiveBus[]>([]);
  const [status, setStatus] = useState<LiveBusStatus>("idle");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    if (!enabled) return;

    const hold = holdFor("fleet");
    let cancelled = false;
    let seq = 0;

    const load = async (initial: boolean) => {
      const mine = ++seq;
      if (initial) setStatus("loading");
      try {
        const response = await fetch("/api/live/all", { cache: "no-store" });
        if (!response.ok) throw new Error("live");
        const payload = (await response.json()) as {
          buses?: LiveBus[];
          updatedAt?: string;
        };
        if (cancelled || mine !== seq) return;
        setOffline(false);
        const incoming = uniqueBuses(payload.buses ?? []);
        if (incoming.length === 0) {
          if (hold.size > 0) {
            setBuses([...hold.values()].map((item) => item.bus));
            setStatus("live");
          } else if (initial) {
            setStatus("error");
          }
          return;
        }
        setBuses(mergeHeld(hold, incoming));
        setUpdatedAt(payload.updatedAt ?? new Date().toISOString());
        setStatus("live");
      } catch {
        if (cancelled || mine !== seq) return;
        setOffline(true);
        if (hold.size > 0) {
          setBuses([...hold.values()].map((item) => item.bus));
          setStatus("live");
          return;
        }
        setStatus("error");
      }
    };

    void load(true);
    const timer = window.setInterval(() => {
      void load(false);
    }, FLEET_REFRESH_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [enabled]);

  return {
    buses,
    status: enabled ? status : ("idle" as LiveBusStatus),
    updatedAt,
    offline: enabled && offline,
  };
}
