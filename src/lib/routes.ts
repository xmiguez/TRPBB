import type { BusLine } from "@/lib/types";
import rawLines from "@/data/concepcion-lines.json";

/** Recorridos del Gran Concepción publicados por Red Regional (GTFS). */
export const BUS_LINES = rawLines as BusLine[];

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase();
}

export function searchLines(query: string, lines: BusLine[] = BUS_LINES): BusLine[] {
  const normalized = fold(query.trim());
  if (!normalized) return lines;

  return lines.filter((line) => {
    const haystack = [
      line.code,
      line.name,
      line.operator,
      ...line.variants.flatMap((variant) => [
        variant.code,
        variant.name,
        variant.origin,
        variant.destination,
        variant.schedule,
        ...variant.landmarks.map((stop) => stop.name),
      ]),
    ]
      .join(" ");

    return fold(haystack).includes(normalized);
  });
}
