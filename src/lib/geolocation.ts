export type Fix = { lat: number; lng: number; accuracy: number };

const EARTH_RADIUS_M = 6_371_000;

function distanceM(a: Fix, b: Fix) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/**
 * Browsers often start with a coarse Wi-Fi/IP fix and later refine it with GPS,
 * but can also fall back to a coarse one. A new fix that is clearly worse than the
 * current one and lies inside its error circle carries no information, so it is
 * dropped instead of making the dot jump around.
 */
export function mergeFix(previous: Fix | null, next: Fix): Fix {
  if (!previous) return next;
  const worse = next.accuracy > previous.accuracy * 1.5;
  if (worse && distanceM(previous, next) <= previous.accuracy) return previous;
  return next;
}

const GOOD_ENOUGH_M = 40;

/** Waits briefly for a fix that is accurate enough, settling for the best one seen. */
export function acquireFix(options: { timeoutMs?: number; maximumAge?: number } = {}): Promise<Fix> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maximumAge = options.maximumAge ?? 0;
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("unsupported"));
      return;
    }
    let best: Fix | null = null;
    let finished = false;
    let watchId = 0;
    let timer = 0;

    const finish = (error?: unknown) => {
      if (finished) return;
      finished = true;
      navigator.geolocation.clearWatch(watchId);
      window.clearTimeout(timer);
      if (best) resolve(best);
      else reject(error ?? new Error("timeout"));
    };

    watchId = navigator.geolocation.watchPosition(
      (position) => {
        const fix = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        };
        if (!best || fix.accuracy < best.accuracy) best = fix;
        if (best.accuracy <= GOOD_ENOUGH_M) finish();
      },
      (error) => finish(error),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge }
    );
    timer = window.setTimeout(() => finish(), timeoutMs);
  });
}
