import type { TripPlace } from "@/lib/plan-trip";

export const GEO_BOUNDS = {
  minLat: -37.05,
  maxLat: -36.68,
  minLng: -73.22,
  maxLng: -72.9,
};

const USER_AGENT = "TRPBB/0.1 (planificador Gran Concepcion)";

const STREET_ALIASES: Record<string, string> = {
  ohiggins: "O'Higgins",
  "o higgins": "O'Higgins",
  "o'higgins": "O'Higgins",
};

const COMMUNE_BOXES: Record<string, typeof GEO_BOUNDS> = {
  Concepción: { minLat: -36.86, maxLat: -36.785, minLng: -73.105, maxLng: -72.985 },
  Talcahuano: { minLat: -36.785, maxLat: -36.69, minLng: -73.18, maxLng: -73.03 },
  Hualpén: { minLat: -36.81, maxLat: -36.755, minLng: -73.18, maxLng: -73.08 },
  "San Pedro de la Paz": { minLat: -36.88, maxLat: -36.825, minLng: -73.17, maxLng: -73.07 },
  Chiguayante: { minLat: -36.94, maxLat: -36.85, minLng: -73.05, maxLng: -72.98 },
  Penco: { minLat: -36.76, maxLat: -36.71, minLng: -73.02, maxLng: -72.96 },
  Tomé: { minLat: -36.66, maxLat: -36.6, minLng: -73.0, maxLng: -72.93 },
  Coronel: { minLat: -37.05, maxLat: -36.95, minLng: -73.2, maxLng: -73.12 },
  Lota: { minLat: -37.11, maxLat: -37.07, minLng: -73.18, maxLng: -73.14 },
  Hualqui: { minLat: -36.98, maxLat: -36.94, minLng: -73.0, maxLng: -72.92 },
};

const COMMUNES: { name: string; pattern: string }[] = [
  { name: "San Pedro de la Paz", pattern: "san pedro( de la paz)?" },
  { name: "Concepción", pattern: "concepcion" },
  { name: "Talcahuano", pattern: "talcahuano" },
  { name: "Hualpén", pattern: "hualpen" },
  { name: "Chiguayante", pattern: "chiguayante" },
  { name: "Penco", pattern: "penco" },
  { name: "Tomé", pattern: "tome" },
  { name: "Coronel", pattern: "coronel" },
  { name: "Lota", pattern: "lota" },
  { name: "Hualqui", pattern: "hualqui" },
];

type Point = { lat: number; lng: number };

type OverpassWay = {
  type: "way";
  geometry?: { lat: number; lon: number }[];
};

type OverpassNode = {
  type: "node";
  lat?: number;
  lon?: number;
  tags?: Record<string, string>;
};

export type ParsedAddress = {
  street: string | null;
  number: string | null;
  city: string | null;
};

export function parseChileanAddress(query: string): ParsedAddress {
  let rest = fold(query).replace(/,/g, " ").replace(/\s+/g, " ").trim();
  rest = rest.replace(/\s+chile$/, "").trim();

  let city: string | null = null;
  for (const commune of COMMUNES) {
    const match = rest.match(new RegExp(`(?:^|\\s)(${commune.pattern})$`));
    if (!match) continue;
    city = commune.name;
    rest = rest.slice(0, match.index).trim();
    break;
  }

  rest = rest
    .replace(/^(calle|av(enida|\.)?|p(asa)?je\.?|camino|ruta)\s+/, "")
    .trim();

  const numbered = rest.match(
    /^(.*?)(?:\s+n(?:umero|ro|um|°|º)?\.?\s*|\s+#\s*|\s+)(\d{1,5}[a-d]?)$/i
  );
  if (numbered && numbered[1].trim().length >= 3) {
    return {
      street: titleStreet(numbered[1]),
      number: numbered[2].toUpperCase(),
      city,
    };
  }

  return {
    street: rest.length >= 3 ? titleStreet(rest) : null,
    number: null,
    city,
  };
}

export function formatParsedAddress(parsed: ParsedAddress) {
  if (!parsed.street || !parsed.number) return null;
  return `${parsed.street} ${parsed.number}, ${parsed.city ?? "Concepción"}`;
}

export function guessAddressFromStreets(
  streets: TripPlace[],
  parsed: ParsedAddress
): TripPlace | null {
  const label = formatParsedAddress(parsed);
  if (!label || streets.length === 0) return null;
  const line = streets
    .map((place) => ({ lat: place.lat, lng: place.lng }))
    .sort((left, right) => left.lng - right.lng || left.lat - right.lat);
  const target = Number.parseInt(parsed.number ?? "", 10);
  const point =
    line.length === 1
      ? line[0]
      : interpolateOnStreet(line, [], Number.isFinite(target) ? target : 0) ??
        line[Math.floor(line.length / 2)];
  if (!point) return null;
  return {
    id: `addr:${fold(label)}`,
    label,
    lat: point.lat,
    lng: point.lng,
    kind: "address",
    hint: "Dirección",
  };
}

export async function geocodeStreetNumber(
  parsed: ParsedAddress
): Promise<TripPlace[]> {
  if (!parsed.street || !parsed.number) return [];

  const box = COMMUNE_BOXES[parsed.city ?? "Concepción"] ?? COMMUNE_BOXES.Concepción;
  const data = await fetchOverpass(parsed.street, box);
  if (!data) return [];

  const ways = data.elements.filter(
    (item): item is OverpassWay => item.type === "way" && (item.geometry?.length ?? 0) >= 2
  );
  const localWays = ways.filter((way) => {
    const mid = way.geometry?.[Math.floor((way.geometry.length - 1) / 2)];
    return mid ? inBox({ lat: mid.lat, lng: mid.lon }, box) : false;
  });
  const useWays = localWays.length > 0 ? localWays : ways;
  const components = mergeCloseStreets(
    streetComponents(useWays.map((way) => (way.geometry ?? []).map(toPoint)))
  );
  if (components.length === 0) return [];

  const houses = data.elements.flatMap((item) => {
    if (item.type !== "node" || item.lat == null || item.lon == null) return [];
    const raw = item.tags?.["addr:housenumber"];
    if (!raw) return [];
    const value = Number.parseInt(raw, 10);
    if (!Number.isFinite(value)) return [];
    const point = { lat: item.lat, lng: item.lon };
    if (localWays.length > 0 && !inBox(point, box)) return [];
    return [{ number: value, point }];
  });

  const target = Number.parseInt(parsed.number, 10);
  const line = pickLine(components, houses, target);
  if (line.length < 2) return [];

  const nearby = houses.filter((house) => projectOnLine(line, house.point).offset < 45);
  const exact = nearby.find((house) => house.number === target);
  const point = exact ? exact.point : interpolateOnStreet(line, nearby, target);
  const label = formatParsedAddress(parsed);
  if (!point || !label) return [];
  return [
    {
      id: `addr:${fold(label)}`,
      label,
      lat: point.lat,
      lng: point.lng,
      kind: "address",
      hint: "Dirección",
    },
  ];
}

const overpassCache = new Map<
  string,
  { at: number; data: { elements: Array<OverpassWay | OverpassNode> } | null }
>();

async function fetchOverpass(street: string, box: typeof GEO_BOUNDS) {
  const key = `${fold(street)}:${box.minLat}:${box.minLng}:${box.maxLat}:${box.maxLng}`;
  const hit = overpassCache.get(key);
  if (hit && Date.now() - hit.at < (hit.data ? 15 * 60 * 1000 : 20 * 1000)) {
    return hit.data;
  }

  const name = overpassNamePattern(street);
  const { minLat, minLng, maxLat, maxLng } = box;
  const query = `[out:json][timeout:10];
(
  way["highway"]["name"~"${name}",i](${minLat},${minLng},${maxLat},${maxLng});
  node["addr:street"~"${name}",i]["addr:housenumber"](${minLat},${minLng},${maxLat},${maxLng});
);
out tags geom;`;

  const endpoints = [
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass-api.de/api/interpreter",
  ];

  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          Accept: "application/json",
          "User-Agent": USER_AGENT,
        },
        body: `data=${encodeURIComponent(query)}`,
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) continue;
      const data = (await response.json()) as { elements: Array<OverpassWay | OverpassNode> };
      if (!Array.isArray(data.elements)) continue;
      overpassCache.set(key, { at: Date.now(), data });
      return data;
    } catch {
      continue;
    }
  }

  overpassCache.set(key, { at: Date.now(), data: null });
  return null;
}

function interpolateOnStreet(
  line: Point[],
  houses: { number: number; point: Point }[],
  target: number
): Point | null {
  const samples = houses
    .map((house) => {
      const placed = projectOnLine(line, house.point);
      return { number: house.number, dist: placed.dist, offset: placed.offset };
    })
    .filter((sample) => sample.offset < 45)
    .sort((left, right) => left.dist - right.dist);

  const monotonic: { number: number; dist: number }[] = [];
  for (const sample of samples) {
    const prev = monotonic[monotonic.length - 1];
    if (prev && sample.number + 15 < prev.number) continue;
    monotonic.push(sample);
  }

  const length = pathLength(line);
  if (length < 8) return null;

  if (monotonic.length >= 2) {
    let left = monotonic[0];
    let right = monotonic[monotonic.length - 1];
    for (let index = 0; index < monotonic.length - 1; index += 1) {
      if (monotonic[index + 1].number < target) continue;
      left = monotonic[index];
      right = monotonic[index + 1];
      break;
    }
    if (target <= monotonic[0].number) {
      left = monotonic[0];
      right = monotonic[1];
    }
    const span = right.number - left.number;
    const ratio = span === 0 ? 0 : (target - left.number) / span;
    return pointAt(line, clamp(left.dist + ratio * (right.dist - left.dist), 0, length));
  }

  if (monotonic.length === 1) {
    const metersPerNumber = 1;
    const dist = monotonic[0].dist + (target - monotonic[0].number) * metersPerNumber;
    return pointAt(line, clamp(dist, 0, length));
  }

  const westFirst =
    line[0].lng <= line[line.length - 1].lng ? line : [...line].reverse();
  return pointAt(westFirst, clamp(target, 0, length));
}

function streetComponents(ways: Point[][]): Point[][] {
  const items = ways
    .map(dedupeLine)
    .filter((way) => way.length >= 2)
    .map((points, index) => ({ id: index, points }));
  if (items.length === 0) return [];

  const keyOf = (point: Point) => `${point.lat.toFixed(5)},${point.lng.toFixed(5)}`;
  const byEnd = new Map<string, typeof items>();
  for (const way of items) {
    for (const point of [way.points[0], way.points[way.points.length - 1]]) {
      const key = keyOf(point);
      const list = byEnd.get(key) ?? [];
      list.push(way);
      byEnd.set(key, list);
    }
  }

  const grouped = new Set<number>();
  const components: Point[][] = [];

  for (const seed of items) {
    if (grouped.has(seed.id)) continue;
    const group: typeof items = [];
    const queue = [seed];
    while (queue.length > 0) {
      const way = queue.pop();
      if (!way || grouped.has(way.id)) continue;
      grouped.add(way.id);
      group.push(way);
      for (const point of [way.points[0], way.points[way.points.length - 1]]) {
        for (const next of byEnd.get(keyOf(point)) ?? []) {
          if (!grouped.has(next.id)) queue.push(next);
        }
      }
    }

    const used = new Set<number>();
    const start = group
      .flatMap((way) => [way.points[0], way.points[way.points.length - 1]])
      .sort((left, right) => left.lng - right.lng || right.lat - left.lat)[0];
    const line: Point[] = [start];
    let current = start;
    while (used.size < group.length) {
      const candidates = (byEnd.get(keyOf(current)) ?? []).filter(
        (way) => group.some((item) => item.id === way.id) && !used.has(way.id)
      );
      if (candidates.length === 0) break;
      const way = candidates[0];
      used.add(way.id);
      const forward = keyOf(way.points[0]) === keyOf(current);
      const next = forward ? way.points : [...way.points].reverse();
      line.push(...next.slice(1));
      current = next[next.length - 1];
    }
    const clean = dedupeLine(line);
    if (clean.length >= 2) components.push(clean);
  }

  return components;
}

function mergeCloseStreets(components: Point[][]) {
  const remaining = components.filter((line) => line.length >= 2);
  const merged: Point[][] = [];

  while (remaining.length > 0) {
    let line = remaining.shift();
    if (!line) break;
    let joined = true;
    while (joined) {
      joined = false;
      for (let index = 0; index < remaining.length; index += 1) {
        const next = joinIfClose(line, remaining[index], 360);
        if (!next) continue;
        line = next;
        remaining.splice(index, 1);
        joined = true;
        break;
      }
    }
    merged.push(line);
  }

  return merged;
}

function joinIfClose(left: Point[], right: Point[], maxGap: number) {
  const options = [
    { gap: meters(left[left.length - 1], right[0]), line: [...left, ...right] },
    { gap: meters(left[left.length - 1], right[right.length - 1]), line: [...left, ...[...right].reverse()] },
    { gap: meters(left[0], right[right.length - 1]), line: [...right, ...left] },
    { gap: meters(left[0], right[0]), line: [...[...right].reverse(), ...left] },
  ].sort((a, b) => a.gap - b.gap);
  if (options[0].gap > maxGap) return null;
  return dedupeLine(options[0].line);
}

function pickLine(
  components: Point[][],
  houses: { number: number; point: Point }[],
  target: number
) {
  const ranked = components.map((line) => {
    const nearby = houses.filter((house) => projectOnLine(line, house.point).offset < 45);
    const numbers = nearby.map((house) => house.number);
    const brackets =
      numbers.some((value) => value <= target) && numbers.some((value) => value >= target);
    return {
      line,
      brackets,
      nearby: nearby.length,
      length: pathLength(line),
    };
  });
  ranked.sort(
    (left, right) =>
      Number(right.brackets) - Number(left.brackets) ||
      right.nearby - left.nearby ||
      right.length - left.length
  );
  return ranked[0]?.line ?? [];
}

function projectOnLine(line: Point[], point: Point) {
  let best = { dist: 0, offset: Infinity };
  let walked = 0;
  for (let index = 1; index < line.length; index += 1) {
    const from = line[index - 1];
    const to = line[index];
    const length = meters(from, to);
    const t = length === 0 ? 0 : clamp(dotRatio(from, to, point), 0, 1);
    const projected = {
      lat: from.lat + (to.lat - from.lat) * t,
      lng: from.lng + (to.lng - from.lng) * t,
    };
    const offset = meters(point, projected);
    if (offset < best.offset) best = { dist: walked + t * length, offset };
    walked += length;
  }
  return best;
}

function pointAt(line: Point[], distance: number): Point {
  let remaining = distance;
  for (let index = 1; index < line.length; index += 1) {
    const from = line[index - 1];
    const to = line[index];
    const length = meters(from, to);
    if (remaining <= length || index === line.length - 1) {
      const t = length === 0 ? 0 : clamp(remaining / length, 0, 1);
      return {
        lat: from.lat + (to.lat - from.lat) * t,
        lng: from.lng + (to.lng - from.lng) * t,
      };
    }
    remaining -= length;
  }
  return line[line.length - 1];
}

function pathLength(line: Point[]) {
  let total = 0;
  for (let index = 1; index < line.length; index += 1) {
    total += meters(line[index - 1], line[index]);
  }
  return total;
}

function dotRatio(from: Point, to: Point, point: Point) {
  const dx = to.lng - from.lng;
  const dy = to.lat - from.lat;
  const length2 = dx * dx + dy * dy;
  if (length2 === 0) return 0;
  return ((point.lng - from.lng) * dx + (point.lat - from.lat) * dy) / length2;
}

function meters(from: Point, to: Point) {
  const earth = 6371000;
  const dLat = ((to.lat - from.lat) * Math.PI) / 180;
  const dLng = ((to.lng - from.lng) * Math.PI) / 180;
  const lat1 = (from.lat * Math.PI) / 180;
  const lat2 = (to.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(h));
}

function dedupeLine(line: Point[]) {
  const next: Point[] = [];
  for (const point of line) {
    const prev = next[next.length - 1];
    if (prev && meters(prev, point) < 0.4) continue;
    next.push(point);
  }
  return next;
}

function toPoint(value: { lat: number; lon: number }): Point {
  return { lat: value.lat, lng: value.lon };
}

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function titleStreet(value: string) {
  const folded = fold(value).replace(/'/g, "");
  if (STREET_ALIASES[folded]) return STREET_ALIASES[folded];
  const small = new Set(["de", "del", "la", "las", "el", "los", "y"]);
  return value
    .split(/\s+/)
    .filter(Boolean)
    .map((word, index) => {
      if (index > 0 && small.has(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function overpassNamePattern(street: string) {
  const folded = fold(street).replace(/'/g, "");
  const token =
    folded === "ohiggins" || folded === "o higgins"
      ? "o.?higgins"
      : folded.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, ".?");
  return `(^| )${token}$`;
}

function inBox(point: Point, box: typeof GEO_BOUNDS) {
  return (
    point.lat >= box.minLat &&
    point.lat <= box.maxLat &&
    point.lng >= box.minLng &&
    point.lng <= box.maxLng
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
