import type { Coordinates } from "@/lib/types";

const PRECISION = 1e5;

/** Decodifica una polilínea de precisión 5 (formato de `scripts/lib/line-codec.mjs`). */
export function decodePolyline(text: string): Coordinates[] {
  const points: Coordinates[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  const read = () => {
    let result = 0;
    let shift = 0;
    let byte: number;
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
