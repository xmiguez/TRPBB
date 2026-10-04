import { NextRequest } from "next/server";
import { fetchRouteMachines } from "@/lib/live-machines";

export async function GET(request: NextRequest) {
  const route = request.nextUrl.searchParams.get("route") ?? "";
  const direction = request.nextUrl.searchParams.get("direction") ?? "";

  if (!/^[0-9A-Za-z]{2,6}$/.test(route) || (direction !== "I" && direction !== "R")) {
    return Response.json({ error: "Parámetros inválidos" }, { status: 400 });
  }

  try {
    const buses = await fetchRouteMachines(route, direction);
    return Response.json(
      { buses, updatedAt: new Date().toISOString() },
      { headers: { "Cache-Control": "public, s-maxage=2, stale-while-revalidate=3" } }
    );
  } catch {
    return Response.json({ error: "Sin datos en vivo" }, { status: 502 });
  }
}
