import { BUS_LINES } from "@/lib/routes";
import type { BusLine, LiveBus } from "@/lib/types";

export type PlateHit = {
  line: BusLine;
  plate: string;
  variantId: string;
};

export function normalizePlate(value: string) {
  return value.replace(/[\s.-]/g, "").toUpperCase();
}

export function looksLikePlate(query: string) {
  const plate = normalizePlate(query);
  if (plate.length < 3 || plate.length > 8 || !/^[A-Z0-9]+$/.test(plate)) {
    return false;
  }
  const hasLetter = /[A-Z]/.test(plate);
  const hasDigit = /\d/.test(plate);
  if (hasLetter && hasDigit) return plate.length >= 4;
  return hasLetter && plate.length >= 4;
}

export function matchLivePlates(
  query: string,
  buses: LiveBus[],
  lines: BusLine[] = BUS_LINES
): PlateHit[] {
  const needle = normalizePlate(query);
  if (needle.length < 3) return [];

  const byId = new Map(lines.map((line) => [line.id, line]));
  const seen = new Set<string>();
  const hits: PlateHit[] = [];

  for (const bus of buses) {
    if (!bus.plate.includes(needle)) continue;
    const line =
      (bus.lineId ? byId.get(bus.lineId) : undefined) ??
      lines.find((item) => item.code === bus.code);
    if (!line) continue;
    const key = `${bus.plate}:${line.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const variant =
      line.variants.find((item) =>
        bus.direction === "R" ? item.id.endsWith("-R") : !item.id.endsWith("-R")
      ) ?? line.variants[0];
    hits.push({ line, plate: bus.plate, variantId: variant.id });
    if (hits.length >= 8) break;
  }

  return hits;
}
