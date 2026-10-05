import { describe, expect, it } from "vitest";
import { formatParsedAddress, parseChileanAddress, placeFromOverpass } from "@/lib/geocode-address";

describe("parseChileanAddress", () => {
  it("splits street, number and commune", () => {
    expect(parseChileanAddress("Las Heras 1750, Concepción")).toMatchObject({
      number: "1750",
      city: "Concepción",
    });
  });

  it("accepts prefixes and 'nº' markers", () => {
    const parsed = parseChileanAddress("Avenida Collao nº 1234");
    expect(parsed.number).toBe("1234");
    expect(parsed.street?.toLowerCase()).toContain("collao");
  });

  it("keeps a bare street without inventing a number", () => {
    const parsed = parseChileanAddress("Colo Colo");
    expect(parsed.number).toBeNull();
    expect(parsed.street).not.toBeNull();
  });

  it("only formats complete addresses", () => {
    expect(formatParsedAddress({ street: "Collao", number: null, city: null })).toBeNull();
    expect(formatParsedAddress({ street: "Collao", number: "12", city: null })).toBe(
      "Collao 12, Concepción"
    );
  });
});

describe("placeFromOverpass", () => {
  const street = {
    type: "way" as const,
    tags: { highway: "residential", name: "Las Heras" },
    geometry: [
      { lat: -36.82, lon: -73.051 },
      { lat: -36.82, lon: -73.049 },
      { lat: -36.82, lon: -73.047 },
    ],
  };

  it("pins the mapped house instead of interpolating past it", () => {
    const result = placeFromOverpass(
      {
        elements: [
          street,
          { type: "node", lat: -36.82, lon: -73.051, tags: { "addr:housenumber": "100", "addr:street": "Las Heras" } },
          { type: "node", lat: -36.8204, lon: -73.049, tags: { "addr:housenumber": "1750", "addr:street": "Las Heras" } },
          { type: "node", lat: -36.82, lon: -73.047, tags: { "addr:housenumber": "2000", "addr:street": "Las Heras" } },
        ],
      },
      { street: "Las Heras", number: "1750", city: "Concepción" }
    );
    expect(result[0]?.precision).toBe("exact");
    expect(result[0]?.lat).toBeCloseTo(-36.8204, 5);
    expect(result[0]?.lng).toBeCloseTo(-73.049, 5);
  });
});
