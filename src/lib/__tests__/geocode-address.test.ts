import { describe, expect, it } from "vitest";
import { formatParsedAddress, parseChileanAddress } from "@/lib/geocode-address";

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
