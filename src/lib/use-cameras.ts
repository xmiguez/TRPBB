"use client";

import { useEffect, useState } from "react";
import { CAMERAS, type TrafficCamera } from "@/lib/cameras";

const REFRESH_MS = 4 * 60_000;

export function useCameras(enabled: boolean) {
  const [cameras, setCameras] = useState<TrafficCamera[]>(CAMERAS);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/cameras", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as { cameras?: TrafficCamera[] };
        if (!cancelled && data.cameras) setCameras(data.cameras);
      } catch {
        // keep the last list
      }
    };
    void load();
    const id = window.setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [enabled]);

  return cameras;
}
