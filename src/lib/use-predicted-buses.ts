"use client";

import { useEffect, useRef, useState } from "react";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";
import { BUS_LINES } from "@/lib/routes";
import {
  buildPathIndex,
  estimateSpeed,
  predictBus,
  type BusMotion,
  type PathIndex,
} from "@/lib/predict-bus";

const pathsByKey = new Map<string, PathIndex>();
const motions = new Map<string, BusMotion>();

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
    if (direction === bus.direction) {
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

export function usePredictedBuses(
  buses: LiveBus[],
  line: BusLine | null,
  variant: RouteVariant | null = null
) {
  const [predicted, setPredicted] = useState(buses);
  const busesRef = useRef(buses);
  const lineRef = useRef(line);
  const variantRef = useRef(variant);
  busesRef.current = buses;
  lineRef.current = line;
  variantRef.current = variant;

  const lineId = line?.id ?? null;
  const variantId = variant?.id ?? null;
  const busesKey = buses.map((bus) => `${bus.plate}:${bus.seenAt}`).join("|");

  useEffect(() => {
    const project = () => {
      const now = Date.now();
      const current = busesRef.current;
      if (current.length === 0) {
        setPredicted((prev) => (prev.length === 0 ? prev : []));
        return;
      }

      const seen = new Set<string>();
      const next = current.map((bus) => {
        seen.add(bus.plate);
        const path = pathFor(bus, lineRef.current, variantRef.current);
        const previous = motions.get(bus.plate);
        const speed = estimateSpeed(previous, bus, path);
        const stepped = predictBus(bus, path, previous, now, speed);
        motions.set(bus.plate, stepped.motion);
        return stepped.bus;
      });
      for (const plate of [...motions.keys()]) {
        if (!seen.has(plate)) motions.delete(plate);
      }
      setPredicted(next);
    };

    project();
    let frame = 0;
    let last = performance.now();
    const tick = (time: number) => {
      const interval = busesRef.current.length > 40 ? 160 : 50;
      if (time - last >= interval) {
        last = time;
        project();
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [busesKey, lineId, variantId]);

  return predicted;
}
