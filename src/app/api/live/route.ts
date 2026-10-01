import { NextRequest } from "next/server";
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

export async function GET(request: NextRequest) {
  const route = request.nextUrl.searchParams.get("route") ?? "";
  const direction = request.nextUrl.searchParams.get("direction") ?? "";

  if (!/^[0-9A-Za-z]{2,6}$/.test(route) || (direction !== "I" && direction !== "R")) {
    return Response.json({ error: "Parámetros inválidos" }, { status: 400 });
  }

  const url = new URL(
    `https://phone.dtpr.transapp.cl/v7/phone/${ZONE_ID}/synoptic/machines`
  );
  url.searchParams.set("route", route);
  url.searchParams.set("direction", direction);

  try {
    const response = await fetch(url, {
      headers: {
        "Os-type": "Android",
        "App-Version": "2.5.1",
        Accept: "application/json",
      },
      cache: "no-store",
    });

    if (!response.ok) {
      return Response.json({ error: "Sin datos en vivo" }, { status: 502 });
    }

    const payload = (await response.json()) as MachinePayload;
    const buses: LiveBus[] = (payload.machines ?? []).flatMap((machine) => {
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
          direction: direction === "R" ? "R" : "I",
        },
      ];
    });

    return Response.json(
      { buses, updatedAt: new Date().toISOString() },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return Response.json({ error: "Sin datos en vivo" }, { status: 502 });
  }
}
