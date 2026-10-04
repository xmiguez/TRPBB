/**
 * Registra las posiciones de toda la flota para analizar o validar modelos de
 * predicción (p. ej. velocidades aprendidas por tramo). Una línea JSON por micro
 * y consulta, sólo cuando el GPS cambia.
 *
 * Uso: node scripts/record-fleet.mjs [urlBase=http://localhost:3000] [salida=data/fleet-log.jsonl]
 * Mantén `pnpm dev` (o la app desplegada) accesible mientras corre; Ctrl+C para parar.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const base = process.argv[2] ?? "http://localhost:3000";
const out = path.resolve(process.argv[3] ?? "data/fleet-log.jsonl");
const INTERVAL_MS = 6_000;
mkdirSync(path.dirname(out), { recursive: true });

const lastSeen = new Map();
let written = 0;

async function poll() {
  try {
    const response = await fetch(`${base}/api/live/all`, { cache: "no-store" });
    if (!response.ok) throw new Error(String(response.status));
    const { buses = [] } = await response.json();
    const receivedAt = Date.now();
    const lines = [];
    for (const bus of buses) {
      if (lastSeen.get(bus.plate) === bus.seenAt) continue;
      lastSeen.set(bus.plate, bus.seenAt);
      lines.push(JSON.stringify({ receivedAt, ...bus }));
    }
    if (lines.length > 0) {
      appendFileSync(out, `${lines.join("\n")}\n`);
      written += lines.length;
    }
    process.stdout.write(`\r${written} fixes registrados`);
  } catch (error) {
    process.stdout.write(`\nError: ${error.message}\n`);
  }
}

await poll();
setInterval(poll, INTERVAL_MS);
