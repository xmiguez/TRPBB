"use client";

import { useEffect, useState } from "react";
import type { LiveBus, LiveBusStatus } from "@/lib/types";

const REFRESH_MS = 15_000;

export function useLiveBuses(
  route: string | null,
  direction: "I" | "R" | "both" | null
) {
  const [buses, setBuses] = useState<LiveBus[]>([]);
  const [status, setStatus] = useState<LiveBusStatus>("idle");
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!route || !direction) {
      setBuses([]);
      setStatus("idle");
      setUpdatedAt(null);
      return;
    }

    let cancelled = false;

    const load = async (initial: boolean) => {
      if (initial) setStatus("loading");
      try {
        const directions = direction === "both" ? (["I", "R"] as const) : [direction];
        const responses = await Promise.all(
          directions.map((item) =>
            fetch(`/api/live?route=${encodeURIComponent(route)}&direction=${item}`)
          )
        );
        if (responses.some((response) => !response.ok)) throw new Error("live");
        const payloads = (await Promise.all(
          responses.map((response) => response.json())
        )) as Array<{ buses: LiveBus[]; updatedAt: string }>;
        if (cancelled) return;
        const seen = new Set<string>();
        setBuses(
          payloads.flatMap((payload) =>
            payload.buses.filter((bus) => {
              if (seen.has(bus.plate)) return false;
              seen.add(bus.plate);
              return true;
            })
          )
        );
        setUpdatedAt(payloads[0]?.updatedAt ?? new Date().toISOString());
        setStatus("live");
      } catch {
        if (!cancelled) setStatus("error");
      }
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

  return { buses, status, updatedAt };
}
