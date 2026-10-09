"use client";

import { useEffect, useRef, useState } from "react";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";
import type { SpeedProfile } from "@/lib/learned-speed";
import { BUS_LINES } from "@/lib/routes";
import { serviceIdOf } from "@/lib/fleet-history";
import {
  buildPathIndex,
  estimateSpeed,
  predictBus,
  type BusMotion,
  type PathIndex,
  type PredictedBus,
} from "@/lib/predict-bus";

const pathsByKey = new Map<string, PathIndex>();

function warmPaths() {
  if (pathsByKey.size > 0) return;
  for (const source of BUS_LINES) {
    for (const variant of source.variants) {
      const direction = variant.id.endsWith("-R") ? "R" : "I";
      const index = buildPathIndex(variant.path);
      if (!index) continue;
      pathsByKey.set(`${source.id}|${direction}`, index);
      pathsByKey.set(`${source.code}|${direction}`, index);
    }
  }
}

function rememberPath(key: string, points: { lat: number; lng: number }[]) {
  const existing = pathsByKey.get(key);
  if (existing) return existing;
  const index = buildPathIndex(points);
  if (index) pathsByKey.set(key, index);
  return index;
}

function pathFor(bus: LiveBus, line: BusLine | null, variant: RouteVariant | null) {
  warmPaths();
  if (variant && line) {
    const direction = variant.id.endsWith("-R") ? "R" : "I";
    const sameLine =
      (!bus.code || bus.code === line.code) && (!bus.lineId || bus.lineId === line.id);
    if (sameLine && direction === bus.direction) {
      const indexed = rememberPath(`${line.id}|${direction}`, variant.path);
      if (indexed) return indexed;
    }
  }

  const keys = [
    bus.lineId ? `${bus.lineId}|${bus.direction}` : null,
    bus.code ? `${bus.code}|${bus.direction}` : null,
    line ? `${line.id}|${bus.direction}` : null,
    line ? `${line.code}|${bus.direction}` : null,
  ].filter((key): key is string => Boolean(key));

  for (const key of keys) {
    const cached = pathsByKey.get(key);
    if (cached) return cached;
  }
  return null;
}

function profileFor(
  bus: LiveBus,
  variant: RouteVariant | null,
  profiles: Record<string, SpeedProfile>
) {
  const fromBus = serviceIdOf(bus);
  if (fromBus && profiles[fromBus]) return profiles[fromBus];
  if (variant && profiles[variant.id]) return profiles[variant.id];
  return undefined;
}

export function usePredictedBuses(
  buses: LiveBus[],
  line: BusLine | null,
  variant: RouteVariant | null = null,
  profiles: Record<string, SpeedProfile> = {}
) {
  const [predicted, setPredicted] = useState<PredictedBus[]>(buses);
  const motion = useRef(new Map<string, BusMotion>());
  const busesRef = useRef(buses);
  const lineRef = useRef(line);
  const variantRef = useRef(variant);
  const profilesRef = useRef(profiles);
  busesRef.current = buses;
  lineRef.current = line;
  variantRef.current = variant;
  profilesRef.current = profiles;

  useEffect(() => {
    const project = () => {
      const now = Date.now();
      const current = busesRef.current;
      const seen = new Set<string>();
      const next = current.map((bus) => {
        seen.add(bus.plate);
        if (bus.estimated) return bus;
        const path = pathFor(bus, lineRef.current, variantRef.current);
        const previous = motion.current.get(bus.plate);
        const speed = estimateSpeed(previous, bus, path);
        const state: BusMotion = {
          plate: bus.plate,
          seenAt: bus.seenAt,
          speed,
          lat: bus.lat,
          lng: bus.lng,
          along: path === previous?.path ? previous?.along : undefined,
        };
        const result = predictBus(
          bus,
          path,
          state,
          now,
          profileFor(bus, variantRef.current, profilesRef.current)
        );
        state.along = result.glide?.fixAlong;
        state.path = path;
        motion.current.set(bus.plate, state);
        return result;
      });
      for (const plate of [...motion.current.keys()]) {
        if (!seen.has(plate)) motion.current.delete(plate);
      }
      setPredicted(next);
    };

    project();
    const timer = window.setInterval(project, buses.length > 40 ? 1000 : 500);
    return () => window.clearInterval(timer);
  }, [buses, line, profiles, variant]);

  return predicted;
}
