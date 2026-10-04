"use client";

import { useEffect, useMemo, useState } from "react";
import type { Coordinates } from "@/lib/types";
import { straightWalk, walkKey, type WalkRoute } from "@/lib/walk-route";

export type WalkSegment = { from: Coordinates; to: Coordinates };

const resolved = new Map<string, WalkRoute | null>();

/**
 * Real walking paths for each segment. A straight line stands in while the path loads
 * and whenever the router has no answer, so the trip is never left without its walk.
 */
export function useWalkRoutes(segments: WalkSegment[]): WalkRoute[] {
  const [version, refresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    for (const { from, to } of segments) {
      const key = walkKey(from, to);
      if (resolved.has(key)) continue;
      fetch(`/api/walk?from=${from.lat},${from.lng}&to=${to.lat},${to.lng}`, {
        signal: controller.signal,
      })
        .then((response) => (response.ok ? response.json() : null))
        .then((payload: { route?: WalkRoute | null } | null) => {
          resolved.set(key, payload?.route ?? null);
          refresh((tick) => tick + 1);
        })
        .catch(() => undefined);
    }
    return () => controller.abort();
  }, [segments]);

  return useMemo(
    () =>
      segments.map(({ from, to }) => resolved.get(walkKey(from, to)) ?? straightWalk(from, to)),
    // `version` signals that `resolved` gained entries since the last render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [segments, version]
  );
}
