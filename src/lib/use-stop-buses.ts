"use client";

import { useEffect, useState } from "react";
import type { StopLine } from "@/lib/map-stops";
import type { LiveBus, LiveBusStatus } from "@/lib/types";
import { useLatest } from "@/lib/use-latest";

const REFRESH_MS = 10_000;
const HOLD_MS = 100_000;

export type StopBuses = {
  buses: Record<string, LiveBus[]>;
  status: LiveBusStatus;
};

type HeldBus = {
  bus: LiveBus;
  lastSeen: number;
};

function uniqueBuses(incoming: LiveBus[]) {
  const seen = new Set<string>();
  return incoming.filter((bus) => {
    if (seen.has(bus.plate)) return false;
    seen.add(bus.plate);
    return true;
  });
}

function mergeHeld(hold: Map<string, HeldBus>, incoming: LiveBus[] | null) {
  const now = Date.now();
  if (incoming) {
    for (const bus of incoming) {
      hold.set(bus.plate, { bus, lastSeen: now });
    }
  }
  for (const [plate, item] of hold) {
    if (now - item.lastSeen > HOLD_MS) hold.delete(plate);
  }
  return [...hold.values()].map((item) => item.bus);
}

async function fetchLineOnce(line: StopLine) {
  const response = await fetch(
    `/api/live?route=${encodeURIComponent(line.code)}&direction=${line.direction}`,
    { cache: "no-store" }
  );
  if (!response.ok) return null;
  const payload = (await response.json()) as { buses?: LiveBus[] };
  return uniqueBuses(payload.buses ?? []);
}

async function fetchLine(line: StopLine) {
  try {
    const first = await fetchLineOnce(line);
    if (first !== null) return first;
  } catch {
    /* retry */
  }
  try {
    await new Promise((resolve) => window.setTimeout(resolve, 600));
    return await fetchLineOnce(line);
  } catch {
    return null;
  }
}

/** Live GPS for every service that calls at a stop. */
export function useStopBuses(
  lines: StopLine[],
  onData?: (data: Record<string, LiveBus[]>) => void
): StopBuses {
  const [buses, setBuses] = useState<Record<string, LiveBus[]>>({});
  const [status, setStatus] = useState<LiveBusStatus>("idle");
  const key = lines.map((line) => line.serviceId).join("|");
  const linesRef = useLatest(lines);
  const onDataRef = useLatest(onData);
  const empty = lines.length === 0;

  useEffect(() => {
    const current = linesRef.current;
    if (current.length === 0) {
      setBuses({});
      setStatus("idle");
      return;
    }

    const holds = new Map<string, Map<string, HeldBus>>();
    let cancelled = false;
    let seq = 0;

    const load = async (initial: boolean) => {
      const mine = ++seq;
      if (initial) setStatus("loading");
      const fetched: Record<string, LiveBus[] | null> = {};
      let failed = 0;
      let cursor = 0;

      const worker = async () => {
        while (cursor < current.length) {
          const line = current[cursor];
          cursor += 1;
          const busesOfLine = await fetchLine(line);
          if (busesOfLine == null) {
            failed += 1;
            fetched[line.serviceId] = null;
            continue;
          }
          fetched[line.serviceId] = busesOfLine;
        }
      };

      await Promise.all(Array.from({ length: Math.min(4, current.length) }, () => worker()));
      if (cancelled || mine !== seq) return;

      const next: Record<string, LiveBus[]> = {};
      for (const line of current) {
        let hold = holds.get(line.serviceId);
        if (!hold) {
          hold = new Map();
          holds.set(line.serviceId, hold);
        }
        next[line.serviceId] = mergeHeld(hold, fetched[line.serviceId] ?? null);
      }
      setBuses(next);
      setStatus(failed === current.length ? "error" : "live");
      onDataRef.current?.(next);
    };

    void load(true);
    const timer = window.setInterval(() => {
      void load(false);
    }, REFRESH_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [key, linesRef, onDataRef]);

  return empty ? { buses: {}, status: "idle" } : { buses, status };
}
