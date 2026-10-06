"use client";

import { useEffect, useState } from "react";
import { BUS_LINES } from "@/lib/routes";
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

const TRAIN_LINES = BUS_LINES.filter((line) => line.mode === "train");

export function useAllScheduledTrains(enabled: boolean) {
  const [trains, setTrains] = useState<LiveBus[]>([]);

  useEffect(() => {
    if (!enabled) return;
    const tick = () => setTrains(TRAIN_LINES.flatMap((line) => scheduledTrains(line)));
    const first = window.setTimeout(tick, 0);
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [enabled]);

  return enabled ? trains : NO_TRAINS;
}

const NO_TRAINS: LiveBus[] = [];
