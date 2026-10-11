import { afterEach, describe, expect, it, vi } from "vitest";
import { acquireFix, mergeFix } from "../geolocation";

const here = { lat: -36.827, lng: -73.05, accuracy: 15 };

describe("mergeFix", () => {
  it("takes the first fix", () => {
    expect(mergeFix(null, here)).toBe(here);
  });

  it("ignores a coarser fix inside the current error circle", () => {
    const coarse = { lat: -36.82705, lng: -73.05, accuracy: 400 };
    expect(mergeFix(here, coarse)).toBe(here);
  });

  it("accepts a coarser fix when the user clearly moved", () => {
    const moved = { lat: -36.84, lng: -73.05, accuracy: 400 };
    expect(mergeFix(here, moved)).toBe(moved);
  });

  it("accepts a more accurate fix", () => {
    const better = { lat: -36.82701, lng: -73.05, accuracy: 6 };
    expect(mergeFix(here, better)).toBe(better);
  });
});

describe("acquireFix", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubGeo(
    high: (success: PositionCallback, error?: PositionErrorCallback) => void,
    low?: (success: PositionCallback, error?: PositionErrorCallback) => void
  ) {
    vi.stubGlobal("navigator", {
      geolocation: {
        watchPosition(
          success: PositionCallback,
          error: PositionErrorCallback | undefined,
          options: PositionOptions
        ) {
          if (options.enableHighAccuracy) high(success, error);
          else (low ?? high)(success, error);
          return 1;
        },
        clearWatch() {},
      },
    });
  }

  it("keeps a high-accuracy fix", async () => {
    stubGeo((success) => {
      success({
        coords: { latitude: -36.827, longitude: -73.05, accuracy: 12 },
      } as GeolocationPosition);
    });
    await expect(acquireFix({ timeoutMs: 200, enableHighAccuracy: true })).resolves.toMatchObject({
      lat: -36.827,
      lng: -73.05,
      accuracy: 12,
    });
  });

  it("falls back to a coarse point when GPS is unavailable", async () => {
    stubGeo(
      (_success, error) => {
        error?.({
          code: 2,
          message: "unavailable",
          PERMISSION_DENIED: 1,
          POSITION_UNAVAILABLE: 2,
          TIMEOUT: 3,
        } as GeolocationPositionError);
      },
      (success) => {
        success({
          coords: { latitude: -36.83, longitude: -73.05, accuracy: 180 },
        } as GeolocationPosition);
      }
    );
    await expect(acquireFix({ timeoutMs: 200, enableHighAccuracy: true })).resolves.toMatchObject({
      lat: -36.83,
      lng: -73.05,
      accuracy: 180,
    });
  });

  it("keeps watching after Safari reports a timeout, then takes the Wi-Fi fix", async () => {
    stubGeo((success, error) => {
      error?.({
        code: 3,
        message: "timeout",
        PERMISSION_DENIED: 1,
        POSITION_UNAVAILABLE: 2,
        TIMEOUT: 3,
      } as GeolocationPositionError);
      queueMicrotask(() =>
        success({
          coords: { latitude: -36.827, longitude: -73.05, accuracy: 80 },
        } as GeolocationPosition)
      );
    });
    await expect(acquireFix({ timeoutMs: 200, enableHighAccuracy: true })).resolves.toMatchObject({
      lat: -36.827,
      lng: -73.05,
      accuracy: 80,
    });
  });
});
