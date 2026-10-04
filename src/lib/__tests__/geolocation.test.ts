import { describe, expect, it } from "vitest";
import { mergeFix } from "../geolocation";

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
