/**
 * Reordena los trazados ya generados de src/data/biotren-lines.json sin volver a
 * consultar Overpass (ver scripts/lib/corridor.mjs).
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { corridorPath, pathLength } from "./lib/corridor.mjs";
import { packLines, unpackLines } from "./lib/line-codec.mjs";

const FILE = path.resolve(import.meta.dirname, "..", "src", "data", "biotren-lines.json");
const lines = unpackLines(JSON.parse(readFileSync(FILE, "utf8")));

for (const line of lines) {
  const forward = line.variants.find((variant) => variant.id.endsWith("-I"));
  const stations = forward.landmarks.map((landmark) => landmark.coordinates);
  const before = pathLength(forward.path);
  const cleaned = corridorPath(stations, forward.path);
  for (const variant of line.variants) {
    variant.path = variant.id.endsWith("-R") ? [...cleaned].reverse() : cleaned;
  }
  console.log(line.id, "antes", Math.round(before), "m · después", Math.round(pathLength(cleaned)), "m");
}

writeFileSync(FILE, `${JSON.stringify(packLines(lines, 4))}\n`);
