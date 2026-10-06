import { fleetPayload } from "@/lib/fleet-snapshot";

export const maxDuration = 60;

const MAX_AGE_MS = 10_000;

export async function GET() {
  try {
    const { buses, updatedAt } = await fleetPayload(MAX_AGE_MS);
    return Response.json(
      { buses, updatedAt },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return Response.json({ error: "Sin datos en vivo" }, { status: 502 });
  }
}
