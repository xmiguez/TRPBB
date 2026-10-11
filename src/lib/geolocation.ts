export type Fix = { lat: number; lng: number; accuracy: number };

const EARTH_RADIUS_M = 6_371_000;
const PERMISSION_DENIED = 1;
const GOOD_ENOUGH_M = 40;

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

/** Permission denied is final. Timeout / unavailable often precede a Wi-Fi fix on Safari Mac. */
export function isFatalGeoError(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return Number((error as { code: unknown }).code) === PERMISSION_DENIED;
}

/**
 * Options that Safari on a Mac can actually fulfill. Passing `timeout` here makes
 * WebKit fail immediately (no GPS chip), so the wait is bounded by the caller.
 */
export function geoWatchOptions(options: {
  enableHighAccuracy: boolean;
  maximumAge: number;
}): PositionOptions {
  return {
    enableHighAccuracy: options.enableHighAccuracy,
    maximumAge: options.maximumAge,
  };
}

function macWithoutGps() {
  return typeof navigator !== "undefined" && /Macintosh/.test(navigator.userAgent);
}

function watchFix(options: {
  timeoutMs: number;
  maximumAge: number;
  enableHighAccuracy: boolean;
}): Promise<Fix> {
  const { timeoutMs, maximumAge, enableHighAccuracy } = options;
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("unsupported"));
      return;
    }
    let best: Fix | null = null;
    let finished = false;
    let watchId = 0;
    const timer = setTimeout(() => finish(), timeoutMs);

    function finish(error?: unknown) {
      if (finished) return;
      finished = true;
      navigator.geolocation.clearWatch(watchId);
      clearTimeout(timer);
      if (best) resolve(best);
      else reject(error ?? new Error("timeout"));
    }

    watchId = navigator.geolocation.watchPosition(
      (position) => {
        const fix = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        };
        if (!best || fix.accuracy < best.accuracy) best = fix;
        if (best.accuracy <= GOOD_ENOUGH_M || !enableHighAccuracy) finish();
      },
      (error) => {
        if (best) finish();
        else if (isFatalGeoError(error)) finish(error);
        // Safari Mac reports POSITION_UNAVAILABLE / TIMEOUT, then a Wi-Fi point.
      },
      geoWatchOptions({ enableHighAccuracy, maximumAge })
    );
  });
}

/** Waits briefly for a fix that is accurate enough, settling for the best one seen. */
export function acquireFix(
  options: { timeoutMs?: number; maximumAge?: number; enableHighAccuracy?: boolean } = {}
): Promise<Fix> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const maximumAge = options.maximumAge ?? 0;
  const highAccuracy = options.enableHighAccuracy ?? !macWithoutGps();
  return watchFix({ timeoutMs, maximumAge, enableHighAccuracy: highAccuracy }).catch((error) => {
    if (isFatalGeoError(error) || !highAccuracy) throw error;
    return watchFix({
      timeoutMs: Math.min(timeoutMs, 6_000),
      maximumAge: Math.max(maximumAge, 60_000),
      enableHighAccuracy: false,
    });
  });
}
