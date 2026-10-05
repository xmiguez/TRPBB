import type { TripPlace } from "@/lib/plan-trip";

export const GEO_BOUNDS = {
  minLat: -37.05,
  maxLat: -36.68,
  minLng: -73.22,
  maxLng: -72.9,
};

const CITY_CENTRE: Point = { lat: -36.827, lng: -73.0503 };
const USER_AGENT = "TRPBB/0.1 (planificador Gran Concepcion)";

const STREET_ALIASES: Record<string, string> = {
  ohiggins: "O'Higgins",
  "o higgins": "O'Higgins",
  "o'higgins": "O'Higgins",
};

export const COMMUNE_BOXES: Record<string, typeof GEO_BOUNDS> = {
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
  tags?: Record<string, string>;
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

/** Last resort when no house numbers could be loaded: the street itself, flagged as approximate. */
export function guessAddressFromStreets(
  streets: TripPlace[],
  parsed: ParsedAddress
): TripPlace | null {
  const label = formatParsedAddress(parsed);
  if (!label || !parsed.street) return null;
  const wanted = fold(parsed.street).replace(/'/g, "");
  const match = streets.find((place) =>
    fold(place.label).replace(/'/g, "").includes(wanted)
  );
  if (!match) return null;
  return {
    id: `addr:${fold(label)}`,
    label,
    lat: match.lat,
    lng: match.lng,
    kind: "address",
    hint: "Ubicación aproximada",
  };
}

export async function geocodeStreetNumber(
  parsed: ParsedAddress
): Promise<TripPlace[]> {
  if (!parsed.street || !parsed.number) return [];

  const box =
    (parsed.city ? COMMUNE_BOXES[parsed.city] : undefined) ?? GEO_BOUNDS;
  const data = await fetchOverpass(parsed.street, box);
  if (!data) return [];
  return placeFromOverpass(data, parsed, box);
}

/** Pure part of the lookup, exported so it can be checked against recorded data. */
export function placeFromOverpass(
  data: OverpassData,
  parsed: ParsedAddress,
  box: typeof GEO_BOUNDS = COMMUNE_BOXES.Concepción
): TripPlace[] {
  if (!parsed.street || !parsed.number) return [];

  const ways = data.elements.filter(
    (item): item is OverpassWay =>
      item.type === "way" && Boolean(item.tags?.highway) && (item.geometry?.length ?? 0) >= 2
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

  // Numbers are mapped both on points and on building outlines (about a third).
  const houses = data.elements.flatMap((item) => {
    const raw = item.tags?.["addr:housenumber"];
    if (!raw) return [];
    const value = Number.parseInt(raw, 10);
    if (!Number.isFinite(value)) return [];
    const point = houseLocation(item);
    if (!point) return [];
    if (localWays.length > 0 && !inBox(point, box)) return [];
    return [{ number: value, point, street: item.tags?.["addr:street"] }];
  });

  const target = Number.parseInt(parsed.number, 10);
  const label = formatParsedAddress(parsed);
  if (!label) return [];

  const named = houses.filter((house) => streetMatches(house.street, parsed.street!));
  const useHouses = named.length > 0 ? named : houses;

  const line = pickLine(components, useHouses, target);
  const nearby =
    line.length >= 2
      ? useHouses.filter((house) => projectOnLine(line, house.point).offset < 55)
      : [];
  const exactNearby = nearby.filter((house) => house.number === target);
  if (exactNearby.length > 0) {
    return [addressPlace(label, centroidOf(exactNearby.map((house) => house.point)), "exact")];
  }

  if (line.length >= 2 && nearby.length >= 2) {
    const point = interpolateOnStreet(line, closestNumbers(nearby, target), target);
    if (point) return [addressPlace(label, point, "interpolated")];
  }

  const direct = interpolateByHouses(useHouses, target);
  if (direct) {
    return [addressPlace(label, direct.point, direct.bracketed ? "interpolated" : "approx")];
  }

  if (line.length >= 2) {
    const point = interpolateOnStreet(line, nearby, target);
    if (point) return [addressPlace(label, point, "approx")];
  }
  return [];
}

function addressPlace(
  label: string,
  point: Point,
  precision: NonNullable<TripPlace["precision"]>
): TripPlace {
  return {
    id: `addr:${fold(label)}`,
    label,
    lat: point.lat,
    lng: point.lng,
    kind: "address",
    hint: precision === "approx" ? "Ubicación aproximada" : "Dirección",
    precision,
  };
}

function centroidOf(points: Point[]): Point {
  return {
    lat: points.reduce((sum, point) => sum + point.lat, 0) / points.length,
    lng: points.reduce((sum, point) => sum + point.lng, 0) / points.length,
  };
}

export type OverpassData = { elements: Array<OverpassWay | OverpassNode> };

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
// Public mirrors are often overloaded or down: start the next one if the previous
// has not answered yet instead of waiting for it to time out.
const OVERPASS_STAGGER_MS = 1_800;
const OVERPASS_TIMEOUT_MS = 9_000;

const overpassCache = new Map<string, { at: number; data: OverpassData | null }>();
const overpassInflight = new Map<string, Promise<OverpassData | null>>();

async function queryOverpass(endpoint: string, query: string, signal: AbortSignal) {
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    },
    body: `data=${encodeURIComponent(query)}`,
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`overpass ${response.status}`);
  const data = (await response.json()) as OverpassData;
  if (!Array.isArray(data.elements)) throw new Error("overpass payload");
  return data;
}

async function raceOverpass(query: string): Promise<OverpassData | null> {
  const abort = new AbortController();
  const deadline = AbortSignal.timeout(OVERPASS_TIMEOUT_MS + OVERPASS_STAGGER_MS * OVERPASS_ENDPOINTS.length);
  const signal = AbortSignal.any([abort.signal, deadline]);

  const attempts = OVERPASS_ENDPOINTS.map(async (endpoint, index) => {
    if (index > 0) {
      await new Promise((resolve) => setTimeout(resolve, OVERPASS_STAGGER_MS * index));
      if (signal.aborted) throw new Error("cancelled");
    }
    return queryOverpass(endpoint, query, AbortSignal.any([signal, AbortSignal.timeout(OVERPASS_TIMEOUT_MS)]));
  });

  try {
    return await Promise.any(attempts);
  } catch {
    return null;
  } finally {
    abort.abort();
  }
}

async function fetchOverpass(street: string, box: typeof GEO_BOUNDS) {
  const key = `${fold(street)}:${box.minLat}:${box.minLng}:${box.maxLat}:${box.maxLng}`;
  const hit = overpassCache.get(key);
  if (hit && Date.now() - hit.at < (hit.data ? 30 * 60 * 1000 : 20 * 1000)) {
    return hit.data;
  }
  const pending = overpassInflight.get(key);
  if (pending) return pending;

  const name = overpassNamePattern(street);
  const { minLat, minLng, maxLat, maxLng } = box;
  const query = `[out:json][timeout:10];
way["highway"]["name"~"${name}",i](${minLat},${minLng},${maxLat},${maxLng})->.streets;
(
  .streets;
  node(around.streets:35)["addr:housenumber"];
  way(around.streets:35)["addr:housenumber"];
);
out tags geom;`;

  const request = raceOverpass(query)
    .then((data) => {
      overpassCache.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => overpassInflight.delete(key));
  overpassInflight.set(key, request);
  return request;
}

type House = { number: number; point: Point };

// Homes numbered n apart on a real street sit roughly 1-3 m per number apart;
// a pair much farther than that belongs to a different street with the same name.
const MAX_METERS_PER_NUMBER = 5;
const SLACK_METERS = 80;
const MAX_EXTRAPOLATION = 2.5;
const MAX_EXTRAPOLATION_NUMBERS = 200;

function plausiblePair(a: House, b: House) {
  const gap = Math.abs(a.number - b.number);
  return meters(a.point, b.point) <= gap * MAX_METERS_PER_NUMBER + SLACK_METERS;
}

function lerp(a: Point, b: Point, t: number): Point {
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/** `bracketed` is false when the target lies outside the mapped numbers. */
export function interpolateByHouses(
  houses: House[],
  target: number
): { point: Point; bracketed: boolean } | null {
  const byNumber = new Map<number, House[]>();
  for (const house of houses) {
    const list = byNumber.get(house.number) ?? [];
    list.push(house);
    byNumber.set(house.number, list);
  }
  const numbers = [...byNumber.keys()].sort((a, b) => a - b);
  const exact = byNumber.get(target) ?? [];
  if (exact.length === 1) return { point: exact[0].point, bracketed: true };
  if (numbers.length < 2) {
    if (exact.length > 1) return { point: centroidOf(exact.map((house) => house.point)), bracketed: true };
    return null;
  }

  const below = numbers.filter((n) => n < target).reverse().slice(0, 8);
  const above = numbers.filter((n) => n > target).slice(0, 8);
  const sameSide = (n: number) => n % 2 === target % 2;

  const candidates: { a: House; b: House; cost: number }[] = [];
  const consider = (first: number, second: number) => {
    for (const a of byNumber.get(first) ?? []) {
      for (const b of byNumber.get(second) ?? []) {
        if (!plausiblePair(a, b)) continue;
        const parity = sameSide(first) && sameSide(second) ? 0 : 1;
        const bracket = (first - target) * (second - target) < 0 ? 0 : 1;
        candidates.push({ a, b, cost: bracket * 10_000 + parity * 40 + Math.abs(second - first) });
      }
    }
  };
  for (const low of below) for (const high of above) consider(low, high);
  if (candidates.length === 0) {
    // Past either end of the mapped numbers: continue the trend of the last two.
    const side = below.length >= above.length ? below : above;
    for (let i = 0; i < side.length; i += 1) {
      for (let j = i + 1; j < side.length; j += 1) consider(side[i], side[j]);
    }
  }
  if (candidates.length === 0) return null;

  candidates.sort((x, y) => x.cost - y.cost);
  const { a, b } = candidates[0];
  const t = (target - a.number) / (b.number - a.number);
  const bracketed = (a.number - target) * (b.number - target) < 0;
  if (!bracketed) {
    const nearest = Math.min(Math.abs(a.number - target), Math.abs(b.number - target));
    if (nearest > MAX_EXTRAPOLATION_NUMBERS) return null;
  }
  if (t < -MAX_EXTRAPOLATION || t > 1 + MAX_EXTRAPOLATION) return null;
  const interpolated = lerp(a.point, b.point, t);
  if (exact.length > 1) {
    const nearest = [...exact].sort(
      (left, right) => meters(left.point, interpolated) - meters(right.point, interpolated)
    )[0];
    return { point: nearest.point, bracketed: true };
  }
  return { point: interpolated, bracketed };
}

function houseLocation(item: OverpassWay | OverpassNode): Point | null {
  if (item.type === "node") {
    return item.lat != null && item.lon != null ? { lat: item.lat, lng: item.lon } : null;
  }
  const geometry = item.geometry ?? [];
  if (geometry.length === 0) return null;
  const lats = geometry.map((point) => point.lat);
  const lngs = geometry.map((point) => point.lon);
  return {
    lat: (Math.min(...lats) + Math.max(...lats)) / 2,
    lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
  };
}

// Interpolating between the numbers right around the target is far more accurate
// than fitting the whole street: blocks differ in how many numbers they use.
function closestNumbers<T extends { number: number }>(houses: T[], target: number) {
  const unique = new Map<number, T>();
  for (const house of houses) {
    if (!unique.has(house.number)) unique.set(house.number, house);
  }
  const sorted = [...unique.values()].sort((a, b) => a.number - b.number);
  const below = sorted.filter((house) => house.number < target).slice(-2);
  const above = sorted.filter((house) => house.number > target).slice(0, 2);
  if (below.length > 0 && above.length > 0) return [below[below.length - 1], above[0]];
  return below.length > 0 ? below : above;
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

  // The line has an arbitrary direction, so numbers may fall as the distance grows.
  let rising = 0;
  let falling = 0;
  for (let index = 1; index < samples.length; index += 1) {
    if (samples[index].number > samples[index - 1].number) rising += 1;
    else if (samples[index].number < samples[index - 1].number) falling += 1;
  }
  const sign = falling > rising ? -1 : 1;
  const wanted = target * sign;

  const monotonic: { number: number; dist: number }[] = [];
  for (const sample of samples) {
    const number = sample.number * sign;
    const prev = monotonic[monotonic.length - 1];
    if (prev && number + 15 < prev.number) continue;
    monotonic.push({ number, dist: sample.dist });
  }

  const length = pathLength(line);
  if (length < 8) return null;

  if (monotonic.length >= 2) {
    let left = monotonic[0];
    let right = monotonic[monotonic.length - 1];
    for (let index = 0; index < monotonic.length - 1; index += 1) {
      if (monotonic[index + 1].number < wanted) continue;
      left = monotonic[index];
      right = monotonic[index + 1];
      break;
    }
    // Outside the known numbers, continue with the slope of the nearest pair
    // rather than the average over the whole street.
    if (wanted <= monotonic[0].number) {
      left = monotonic[0];
      right = monotonic[1];
    } else if (wanted > monotonic[monotonic.length - 1].number) {
      left = monotonic[monotonic.length - 2];
      right = monotonic[monotonic.length - 1];
    }
    const span = right.number - left.number;
    const ratio = span === 0 ? 0 : (wanted - left.number) / span;
    return pointAt(line, clamp(left.dist + ratio * (right.dist - left.dist), 0, length));
  }

  if (monotonic.length === 1) {
    // One known number: walk a metre per number from it, away from the centre when
    // the target is higher and towards it when lower.
    const delta = target - samples[0].number;
    const ahead = pointAt(line, clamp(samples[0].dist + delta, 0, length));
    const behind = pointAt(line, clamp(samples[0].dist - delta, 0, length));
    const farther = meters(ahead, CITY_CENTRE) >= meters(behind, CITY_CENTRE) ? ahead : behind;
    const nearer = farther === ahead ? behind : ahead;
    return delta >= 0 ? farther : nearer;
  }

  // No house numbers mapped: numbering in the Gran Concepción mostly grows away
  // from the centre at roughly a metre per number, so walk that far from the end
  // of the street closest to Plaza Independencia.
  const fromCentre =
    meters(line[0], CITY_CENTRE) <= meters(line[line.length - 1], CITY_CENTRE)
      ? line
      : [...line].reverse();
  return pointAt(fromCentre, clamp(target, 0, length));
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
    const nearby = houses.filter((house) => projectOnLine(line, house.point).offset < 55);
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

function streetMatches(tag: string | undefined, wanted: string) {
  if (!tag) return true;
  const strip = (value: string) =>
    fold(value)
      .replace(/'/g, "")
      .replace(/^(calle|avenida|av\.?|pasaje|pje\.?|camino)\s+/, "")
      .replace(/\s+/g, " ")
      .trim();
  const a = strip(tag);
  const b = strip(wanted);
  return a === b || a.endsWith(` ${b}`) || b.endsWith(` ${a}`);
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
