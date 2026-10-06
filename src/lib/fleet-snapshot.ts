import type { LiveBus } from "@/lib/types";
import { fetchRouteMachines } from "@/lib/live-machines";
import { BUS_LINES, hasLiveFeed } from "@/lib/routes";

const TTL_MS = 3_000;
const WORKERS = 16;

export const TARGETS = BUS_LINES.filter(hasLiveFeed).flatMap((line) => {
  const directions = new Set<"I" | "R">();
  for (const variant of line.variants) {
    directions.add(variant.id.endsWith("-R") ? "R" : "I");
  }
  return [...directions].map((direction) => ({
    code: line.code,
    direction,
    color: line.color,
    lineId: line.id,
    operator: line.operator,
  }));
});

export type FleetPayload = {
  buses: LiveBus[];
  updatedAt: string;
  /** Routes that answered in this scrape; the rest are served from retained data. */
  coverage: { ok: number; total: number };
};

let cache: { at: number; payload: FleetPayload } | null = null;
let inflight: Promise<FleetPayload> | null = null;
const retained = new Map<string, { bus: LiveBus; at: number }>();
const RETAIN_MS = 240_000;

async function loadFleet(): Promise<FleetPayload> {
  const collected: LiveBus[] = [];
  let cursor = 0;
  let answered = 0;

  const worker = async () => {
    while (cursor < TARGETS.length) {
      const index = cursor;
      cursor += 1;
      const target = TARGETS[index];
      try {
        const machines = await fetchRouteMachines(target.code, target.direction);
        answered += 1;
        for (const bus of machines) {
          collected.push({
            ...bus,
            code: target.code,
            color: target.color,
            lineId: target.lineId,
            operator: target.operator,
          });
        }
      } catch {
        // Keep going: a single route outage should not hide the rest of the fleet.
      }
    }
  };

  await Promise.all(Array.from({ length: WORKERS }, () => worker()));

  // The origin is down or blocking us: fail instead of presenting retained data as fresh.
  if (answered === 0) throw new Error("live");

  const now = Date.now();
  for (const bus of collected) {
    retained.set(bus.plate, { bus, at: now });
  }
  for (const [plate, item] of retained) {
    if (now - item.at > RETAIN_MS) retained.delete(plate);
  }

  const seen = new Set<string>();
  const buses = [...retained.values()].flatMap(({ bus }) => {
    if (seen.has(bus.plate)) return [];
    seen.add(bus.plate);
    return [bus];
  });

  return {
    buses,
    updatedAt: new Date().toISOString(),
    coverage: { ok: answered, total: TARGETS.length },
  };
}

export function fleetPayload(maxAgeMs = TTL_MS) {
  if (cache && Date.now() - cache.at < maxAgeMs) {
    return Promise.resolve(cache.payload);
  }
  if (inflight) return inflight;

  inflight = loadFleet()
    .then((payload) => {
      cache = { at: Date.now(), payload };
      return payload;
    })
    .finally(() => {
      inflight = null;
    });

  return inflight;
}
