import type { LiveBus } from "@/lib/types";

const ZONE_ID = "f083f24e-7fee-4fdc-9520-dbbdae877f07";

type MachinePayload = {
  machines?: Array<{
    licensePlate?: string;
    latitude?: number;
    longitude?: number;
    bearing?: number;
    timestamp?: string;
  }>;
};

const ROUTE_TTL_MS = 2_500;
const FETCH_TIMEOUT_MS = 8_000;
const routeCache = new Map<string, { at: number; buses: LiveBus[] }>();
const routeInflight = new Map<string, Promise<LiveBus[]>>();

/**
 * Many clients (and the fleet scrape) ask for the same route within seconds. Sharing one
 * upstream request per route/direction cuts latency and keeps the origin from throttling us.
 */
export function fetchRouteMachines(route: string, direction: "I" | "R"): Promise<LiveBus[]> {
  const key = `${route}|${direction}`;
  const cached = routeCache.get(key);
  if (cached && Date.now() - cached.at < ROUTE_TTL_MS) {
    return Promise.resolve(cached.buses);
  }
  const pending = routeInflight.get(key);
  if (pending) return pending;

  const request = requestRouteMachines(route, direction)
    .then((buses) => {
      routeCache.set(key, { at: Date.now(), buses });
      return buses;
    })
    .finally(() => {
      routeInflight.delete(key);
    });
  routeInflight.set(key, request);
  return request;
}

async function requestRouteMachines(
  route: string,
  direction: "I" | "R"
): Promise<LiveBus[]> {
  const url = new URL(
    `https://phone.dtpr.transapp.cl/v7/phone/${ZONE_ID}/synoptic/machines`
  );
  url.searchParams.set("route", route);
  url.searchParams.set("direction", direction);

  const response = await fetch(url, {
    headers: {
      "Os-type": "Android",
      "App-Version": "2.5.1",
      Accept: "application/json",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error("live");
  }

  const payload = (await response.json()) as MachinePayload;
  return (payload.machines ?? []).flatMap((machine) => {
    const plate = machine.licensePlate?.trim().toUpperCase() ?? "";
    const lat = Number(machine.latitude);
    const lng = Number(machine.longitude);
    if (!/^[A-Z0-9]{5,8}$/.test(plate) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return [];
    }

    return [
      {
        plate,
        lat,
        lng,
        bearing: Number.isFinite(machine.bearing) ? Number(machine.bearing) : 0,
        seenAt: machine.timestamp ?? new Date().toISOString(),
        direction,
        code: route,
      },
    ];
  });
}
