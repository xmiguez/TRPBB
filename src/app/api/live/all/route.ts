import { fleetPayload } from "@/lib/fleet-snapshot";

export const maxDuration = 60;

export async function GET() {
  try {
    const payload = await fleetPayload();
    return Response.json(payload, {
      // Shared across every visitor at the edge, so the origin sees roughly one
      // scrape per few seconds regardless of traffic or instance restarts.
      headers: { "Cache-Control": "public, s-maxage=5, stale-while-revalidate=10" },
    });
  } catch {
    return Response.json({ error: "Sin datos en vivo" }, { status: 502 });
  }
}
