import { describe, expect, it } from "vitest";
import { interpolateByHouses } from "../geocode-address";

const house = (number: number, lat: number, lng: number) => ({ number, point: { lat, lng } });

describe("interpolateByHouses", () => {
  const houses = [house(100, -36.82, -73.050), house(200, -36.82, -73.049), house(300, -36.82, -73.048)];

  it("uses the mapped building when the number exists", () => {
    const result = interpolateByHouses([...houses, house(150, -36.821, -73.0495)], 150);
    expect(result?.bracketed).toBe(true);
    expect(result?.point.lat).toBeCloseTo(-36.821, 4);
    expect(result?.point.lng).toBeCloseTo(-73.0495, 4);
  });

  it("places a number between its neighbours", () => {
    const result = interpolateByHouses(houses, 150);
    expect(result?.bracketed).toBe(true);
    expect(result?.point.lng).toBeCloseTo(-73.0495, 4);
  });

  it("handles numbers that fall along the street", () => {
    const result = interpolateByHouses([...houses].reverse(), 250);
    expect(result?.point.lng).toBeCloseTo(-73.0485, 4);
  });

  it("flags numbers outside the mapped range", () => {
    const result = interpolateByHouses(houses, 350);
    expect(result?.bracketed).toBe(false);
  });

  it("refuses to extrapolate far beyond the data", () => {
    expect(interpolateByHouses(houses, 900)).toBeNull();
  });

  it("ignores pairs that sit on a different street with the same name", () => {
    const result = interpolateByHouses([...houses, house(160, -36.9, -73.2)], 150);
    expect(result?.point.lat).toBeCloseTo(-36.82, 3);
  });
});
