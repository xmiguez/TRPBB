/**
 * Genera src/data/biotren-timetable.json con el itinerario oficial del Biotren
 * (mismos datos que publica mibiotren.cl / EFE Sur). Cada tren queda con su hora
 * en cada estación, en el orden de las estaciones de cada sentido.
 *
 * Los tiempos salen de las parejas origen>destino: "6>origen>destino" con salida (S)
 * y llegada (T). El servidor corta conexiones al azar, por eso se descarga con curl
 * y reintentos.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

const OUT = path.resolve(import.meta.dirname, "..", "src", "data", "biotren-timetable.json");
const SERVICE = "6";

const LINES = {
  L1: [22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11],
  L2: [16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35],
};

function download() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const body = execFileSync(
        "curl",
        ["-sS", "-A", "Mozilla/5.0", "https://db.mibiotren.cl/horariosv4/_all_docs?include_docs=true"],
        { maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }
      );
      return JSON.parse(body.replace(/^\uFEFF/, ""));
    } catch {
      /* conexión cortada: reintentar */
    }
  }
  throw new Error("No se pudo descargar el itinerario");
}

const toMinutes = (value) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};

const docs = new Map(
  download()
    .rows.map((row) => row.doc)
    .filter((doc) => doc._id.startsWith(`${SERVICE}>`))
    .map((doc) => [doc._id, doc.H])
);

/** Un tren por salida; los viajes que arrancan en estaciones intermedias se suman al tren que ya pasa por ahí. */
function trainsFor(order) {
  const trains = [];
  for (let from = 0; from < order.length - 1; from += 1) {
    const origin = order[from];
    const starts = new Map();
    for (let to = from + 1; to < order.length; to += 1) {
      for (const trip of docs.get(`${SERVICE}>${origin}>${order[to]}`) ?? []) {
        const entry = starts.get(trip.S) ?? { days: trip.V, arrivals: new Map() };
        entry.arrivals.set(to, toMinutes(trip.T));
        starts.set(trip.S, entry);
      }
    }
    for (const [start, entry] of starts) {
      const departure = toMinutes(start);
      const existing = trains.find((train) =>
        [...entry.arrivals].some(([index, minute]) => train.a[index] === minute)
      );
      const train = existing ?? {
        days: entry.days,
        a: order.map(() => null),
        d: order.map(() => null),
      };
      train.d[from] = departure;
      for (const [index, minute] of entry.arrivals) train.a[index] = minute;
      if (!existing) trains.push(train);
    }
  }
  const first = (train) => train.d.find((minute) => minute != null) ?? train.a.find((minute) => minute != null);
  return trains.sort((x, y) => first(x) - first(y));
}

const result = {};
for (const [code, order] of Object.entries(LINES)) {
  const forward = trainsFor(order);
  const reverse = trainsFor([...order].reverse());
  result[code] = { I: forward, R: reverse };
  console.log(code, "I", forward.length, "R", reverse.length);
}

writeFileSync(OUT, `${JSON.stringify(result)}\n`);
