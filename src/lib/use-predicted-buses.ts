"use client";

import { useEffect, useMemo, useState } from "react";
import { useLatest } from "@/lib/use-latest";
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

const SAME_SPOT_DEG = 4e-6;
const MAX_PAUSE_MS = 2500;

function sameSpot(a: LiveBus, b: LiveBus) {
  return (
    a.plate === b.plate &&
    a.seenAt === b.seenAt &&
    a.bearing === b.bearing &&
    Math.abs(a.lat - b.lat) < SAME_SPOT_DEG &&
    Math.abs(a.lng - b.lng) < SAME_SPOT_DEG
  );
}

function tickInterval(count: number) {
  if (count > 200) return 450;
  if (count > 40) return 250;
  return 66;
}

export function usePredictedBuses(
  buses: LiveBus[],
  line: BusLine | null,
  variant: RouteVariant | null = null,
  pausedRef?: { current: boolean }
) {
  const [predicted, setPredicted] = useState(buses);
  const busesRef = useLatest(buses);
  const lineRef = useLatest(line);
  const variantRef = useLatest(variant);

  const lineId = line?.id ?? null;
  const variantId = variant?.id ?? null;
  const busesKey = useMemo(
    () => buses.map((bus) => `${bus.plate}:${bus.seenAt}`).join("|"),
    [buses]
  );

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

      // Buses that did not move keep their object, so their markers skip rendering.
      setPredicted((prev) => {
        const before = new Map(prev.map((bus) => [bus.plate, bus]));
        let changed = prev.length !== next.length;
        const merged = next.map((bus, index) => {
          const old = before.get(bus.plate);
          if (old && sameSpot(old, bus)) {
            if (prev[index] !== old) changed = true;
            return old;
          }
          changed = true;
          return bus;
        });
        return changed ? merged : prev;
      });
    };

    project();
    let frame = 0;
    let last = performance.now();
    let pausedAt = 0;
    const tick = (time: number) => {
      if (pausedRef?.current) {
        pausedAt ||= time;
      } else {
        pausedAt = 0;
      }
      // A zoom that never reports its end must not freeze the buses for good.
      const paused = pausedAt > 0 && time - pausedAt < MAX_PAUSE_MS;
      if (!paused && time - last >= tickInterval(busesRef.current.length)) {
        last = time;
        project();
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [busesKey, lineId, variantId, pausedRef, busesRef, lineRef, variantRef]);

  return predicted;
}
