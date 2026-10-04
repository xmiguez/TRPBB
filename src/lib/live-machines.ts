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

export async function fetchRouteMachines(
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
    signal: AbortSignal.timeout(8_000),
  });

  if (!response.ok) {
    throw new Error("live");
  }

  const payload = (await response.json()) as MachinePayload;
  return (payload.machines ?? []).flatMap((machine) => {
    const plate = (machine.licensePlate ?? "")
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, "");
    const lat = Number(machine.latitude);
    const lng = Number(machine.longitude);
    if (!/^[A-Z0-9]{4,8}$/.test(plate) || !Number.isFinite(lat) || !Number.isFinite(lng)) {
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
