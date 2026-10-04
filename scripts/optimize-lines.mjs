/**
 * Aligera `src/data/concepcion-lines.json`: simplifica los trazados (Douglas-Peucker)
 * y los empaqueta como polilíneas. Es idempotente sobre el formato ya empaquetado.
 *
 * Uso: node scripts/optimize-lines.mjs [toleranciaEnMetros]
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { packLines, unpackLines } from "./lib/line-codec.mjs";

const FILE = path.resolve(import.meta.dirname, "..", "src", "data", "concepcion-lines.json");
const tolerance = Number(process.argv[2] ?? 1.5);

const before = readFileSync(FILE, "utf8");
const parsed = JSON.parse(before);
const packed = "stopPath" in parsed[0].variants[0];
const full = packed ? unpackLines(parsed) : parsed;

const output = `${JSON.stringify(packLines(full, tolerance))}\n`;
writeFileSync(FILE, output);

const count = (lines) =>
  lines.reduce((sum, line) => sum + line.variants.reduce((n, v) => n + v.path.length, 0), 0);
console.log(
  JSON.stringify({
    toleranceM: tolerance,
    pointsBefore: count(full),
    pointsAfter: count(unpackLines(JSON.parse(output))),
    bytesBefore: Buffer.byteLength(before),
    bytesAfter: Buffer.byteLength(output),
  })
);
