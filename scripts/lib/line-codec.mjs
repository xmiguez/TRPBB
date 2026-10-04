/**
 * Empaquetado compacto de recorridos: los trazados y las paradas se guardan como
 * polilíneas (precisión 5) y se expanden al cargar el módulo (`src/lib/routes.ts`).
 */

const PRECISION = 1e5;

function encodeValue(value, out) {
  let rest = value < 0 ? ~(value << 1) : value << 1;
  while (rest >= 0x20) {
    out.push(String.fromCharCode((0x20 | (rest & 0x1f)) + 63));
    rest >>= 5;
  }
  out.push(String.fromCharCode(rest + 63));
}

export function encodePolyline(points) {
  const out = [];
  let lat = 0;
  let lng = 0;
  for (const point of points) {
    const nextLat = Math.round(point.lat * PRECISION);
    const nextLng = Math.round(point.lng * PRECISION);
    encodeValue(nextLat - lat, out);
    encodeValue(nextLng - lng, out);
    lat = nextLat;
    lng = nextLng;
  }
  return out.join("");
}

export function decodePolyline(text) {
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const read = () => {
    let result = 0;
    let shift = 0;
    let byte;
    do {
      byte = text.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (index < text.length) {
    lat += read();
    lng += read();
    points.push({ lat: lat / PRECISION, lng: lng / PRECISION });
  }
  return points;
}

const METERS_PER_DEG = 111_320;

function distanceToSegment(point, start, end, cosLat) {
  const px = (point.lng - start.lng) * cosLat;
  const py = point.lat - start.lat;
  const vx = (end.lng - start.lng) * cosLat;
  const vy = end.lat - start.lat;
  const span = vx * vx + vy * vy;
  const t = span === 0 ? 0 : Math.max(0, Math.min(1, (px * vx + py * vy) / span));
  return Math.hypot(px - t * vx, py - t * vy) * METERS_PER_DEG;
}

/** Douglas-Peucker iterativo; `toleranceM` en metros. */
export function simplify(points, toleranceM) {
  if (points.length < 3 || toleranceM <= 0) return points;
  const cosLat = Math.cos((points[0].lat * Math.PI) / 180);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [first, last] = stack.pop();
    let worst = 0;
    let worstIndex = -1;
    for (let index = first + 1; index < last; index += 1) {
      const gap = distanceToSegment(points[index], points[first], points[last], cosLat);
      if (gap > worst) {
        worst = gap;
        worstIndex = index;
      }
    }
    if (worstIndex !== -1 && worst > toleranceM) {
      keep[worstIndex] = 1;
      stack.push([first, worstIndex], [worstIndex, last]);
    }
  }
  return points.filter((_, index) => keep[index] === 1);
}

export function packLines(lines, toleranceM = 0) {
  return lines.map((line) => ({
    ...line,
    variants: line.variants.map(({ path, landmarks, ...variant }) => ({
      ...variant,
      path: encodePolyline(simplify(path, toleranceM)),
      stopPath: encodePolyline(landmarks.map((stop) => stop.coordinates)),
      stops: landmarks.map((stop) => [stop.id, stop.name]),
    })),
  }));
}

export function unpackLines(packed) {
  return packed.map((line) => ({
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
