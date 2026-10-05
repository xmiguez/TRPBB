/**
 * Ordena los nodos de vía que caen en el corredor entre estaciones consecutivas.
 * El camino más corto sobre OSM salta entre vías paralelas desconectadas y da
 * vueltas de decenas de km; aquí cada punto se ubica por su avance a lo largo de
 * la cadena de estaciones, lo que garantiza un recorrido monótono.
 */
const METERS_PER_DEG = 111_320;

export function corridorPath(stations, points, maxCrossM = 250) {
  const cosLat = Math.cos((stations[0].lat * Math.PI) / 180);
  const toXY = (point) => ({ x: point.lng * cosLat * METERS_PER_DEG, y: point.lat * METERS_PER_DEG });
  const chain = stations.map(toXY);
  const cumulative = [0];
  for (let index = 1; index < chain.length; index += 1) {
    cumulative.push(
      cumulative[index - 1] +
        Math.hypot(chain[index].x - chain[index - 1].x, chain[index].y - chain[index - 1].y)
    );
  }

  const placed = stations.map((station, index) => ({
    lat: station.lat,
    lng: station.lng,
    along: cumulative[index],
  }));

  for (const point of points) {
    const { x, y } = toXY(point);
    let best = null;
    for (let index = 1; index < chain.length; index += 1) {
      const start = chain[index - 1];
      const vx = chain[index].x - start.x;
      const vy = chain[index].y - start.y;
      const span = vx * vx + vy * vy;
      const t = span === 0 ? 0 : Math.max(0, Math.min(1, ((x - start.x) * vx + (y - start.y) * vy) / span));
      const cross = Math.hypot(x - (start.x + t * vx), y - (start.y + t * vy));
      if (!best || cross < best.cross) {
        best = { cross, along: cumulative[index - 1] + t * Math.sqrt(span) };
      }
    }
    if (best && best.cross <= maxCrossM) {
      placed.push({ lat: point.lat, lng: point.lng, along: best.along });
    }
  }

  placed.sort((a, b) => a.along - b.along);
  const out = [];
  for (const point of placed) {
    const last = out.at(-1);
    if (last && Math.abs(last.lat - point.lat) < 1e-5 && Math.abs(last.lng - point.lng) < 1e-5) continue;
    out.push({ lat: point.lat, lng: point.lng });
  }
  return out;
}

export function pathLength(points) {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const cosLat = Math.cos((a.lat * Math.PI) / 180);
    total += Math.hypot((b.lng - a.lng) * cosLat, b.lat - a.lat) * METERS_PER_DEG;
  }
  return total;
}
