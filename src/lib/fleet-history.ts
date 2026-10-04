import type { LiveBus } from "@/lib/types";

export type PositionRow = {
  plate: string;
  service_id: string;
  lat: number;
  lng: number;
  along_m: number;
  seen_at: string;
};

/** One stored fix per bus per minute keeps a free database within its quota. */
export const MIN_STORE_INTERVAL_MS = 60_000;

export function serviceIdOf(bus: Pick<LiveBus, "code" | "direction">) {
  return bus.code ? `${bus.code}-${bus.direction}` : null;
}

/**
 * Picks the buses worth persisting: a new GPS fix, not stored in the last minute,
 * and close enough to its route to know how far along it is.
 * `lastStored` is updated for every row returned.
 */
export function selectPositionRows(
  buses: LiveBus[],
  now: number,
  lastStored: Map<string, { seenAt: string; at: number }>,
  locate: (serviceId: string, bus: LiveBus) => number | null
): PositionRow[] {
  const rows: PositionRow[] = [];
  for (const bus of buses) {
    const serviceId = serviceIdOf(bus);
    if (!serviceId || !Number.isFinite(Date.parse(bus.seenAt))) continue;

    const previous = lastStored.get(bus.plate);
    if (previous && (previous.seenAt === bus.seenAt || now - previous.at < MIN_STORE_INTERVAL_MS)) {
      continue;
    }

    const along = locate(serviceId, bus);
    if (along == null) continue;

    lastStored.set(bus.plate, { seenAt: bus.seenAt, at: now });
    rows.push({
      plate: bus.plate,
      service_id: serviceId,
      lat: bus.lat,
      lng: bus.lng,
      along_m: Math.round(along),
      seen_at: new Date(bus.seenAt).toISOString(),
    });
  }
  return rows;
}
