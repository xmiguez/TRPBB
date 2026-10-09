"use client";

import { useEffect, useRef, useState } from "react";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";
import type { SpeedProfile } from "@/lib/learned-speed";
import { serviceIdOf } from "@/lib/fleet-history";
import {
  estimateSpeed,
  predictBus,
  type BusMotion,
  type PredictedBus,
} from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";

function pathFor(bus: LiveBus, line: BusLine | null, variant: RouteVariant | null) {
  if (variant && line) {
    const direction = variant.id.endsWith("-R") ? "R" : "I";
    const sameLine =
      (!bus.code || bus.code === line.code) && (!bus.lineId || bus.lineId === line.id);
    if (sameLine && direction === bus.direction) {
      return pathIndexForService(variant.id);
    }
  }

  const fromBus = serviceIdOf(bus);
  if (fromBus) {
    const indexed = pathIndexForService(fromBus);
    if (indexed) return indexed;
  }

  if (!line) return null;
  const match =
    line.variants.find((item) =>
      bus.direction === "R" ? item.id.endsWith("-R") : !item.id.endsWith("-R")
    ) ?? line.variants[0];
  return match ? pathIndexForService(match.id) : null;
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
      setPredicted((previous) => (previous.length === 0 && next.length === 0 ? previous : next));
    };

    project();
    if (buses.length === 0) return;
    const timer = window.setInterval(project, buses.length > 40 ? 1000 : 500);
    return () => window.clearInterval(timer);
  }, [buses, line, profiles, variant]);

  return predicted;
}
