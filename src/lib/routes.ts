import type { BusLine } from "@/lib/types";
import rawLines from "@/data/concepcion-lines.json";
import biotrenLines from "@/data/biotren-lines.json";
import { decodePolyline } from "@/lib/polyline";

type PackedVariant = Omit<BusLine["variants"][number], "path" | "landmarks"> & {
  path: string;
  stopPath: string;
  stops: [id: string, name: string][];
};
type PackedLine = Omit<BusLine, "variants"> & { variants: PackedVariant[] };

function unpack(lines: PackedLine[]): BusLine[] {
  return lines.map((line) => ({
    ...line,
    variants: line.variants.map(({ path, stopPath, stops, ...variant }) => {
      const coordinates = decodePolyline(stopPath);
      return {
        ...variant,
        path: decodePolyline(path),
        landmarks: stops.map(([id, name], index) => ({
          id,
          name,
          coordinates: coordinates[index],
        })),
      };
    }),
  }));
}

/** Recorridos del Gran Concepción publicados por Red Regional (GTFS) más el Biotren (EFE Sur). */
export const BUS_LINES = [
  ...unpack(rawLines as PackedLine[]),
  ...unpack(biotrenLines as PackedLine[]),
];

export function hasLiveFeed(line: BusLine | null | undefined) {
  return line?.mode !== "train";
}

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
