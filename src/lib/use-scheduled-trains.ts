"use client";

import { useEffect, useState } from "react";
import { scheduledTrains } from "@/lib/scheduled-trains";
import type { BusLine, LiveBus } from "@/lib/types";

export function useScheduledTrains(line: BusLine | null) {
  const [trains, setTrains] = useState<LiveBus[]>([]);

  useEffect(() => {
    if (!line || line.mode !== "train") {
      setTrains([]);
      return;
    }
    const tick = () => setTrains(scheduledTrains(line));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [line]);

  return trains;
}
