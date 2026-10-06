import { describe, expect, it } from "vitest";
import { mergePlaces, nominatimPoi, photonPlace } from "@/lib/place-search";

describe("place search", () => {
  it("names a restaurant from Nominatim with its category and area", () => {
    const place = nominatimPoi({
      place_id: 1,
      name: "Fuente Alemana",
      category: "amenity",
      type: "restaurant",
      lat: "-36.8268",
      lon: "-73.0497",
      address: { road: "Barros Arana", house_number: "1000", city: "Concepción" },
    });
    expect(place?.label).toBe("Fuente Alemana, Concepción");
    expect(place?.hint).toBe("Restaurante · Barros Arana 1000, Concepción");
    expect(place?.kind).toBe("place");
  });

  it("ignores plain roads in Nominatim", () => {
    expect(
      nominatimPoi({ name: "Barros Arana", category: "highway", type: "residential", lat: "-36.8", lon: "-73" })
    ).toBeNull();
  });

  it("converts Photon shops and skips unnamed features", () => {
    const shop = photonPlace({
      geometry: { coordinates: [-73.05, -36.82] },
      properties: { osm_id: 5, osm_type: "N", osm_key: "shop", osm_value: "supermarket", name: "Unimarc", city: "Concepción" },
    });
    expect(shop?.hint).toBe("Supermercado · Concepción");
    expect(photonPlace({ geometry: { coordinates: [-73.05, -36.82] }, properties: { osm_key: "shop" } })).toBeNull();
  });

  it("merges duplicates and lifts names that start with the query", () => {
    const a = { id: "a", label: "Mall Plaza, Concepción", lat: -36.8, lng: -73.05, kind: "place" as const, hint: "Centro comercial" };
    const dup = { ...a, id: "b" };
    const b = { id: "c", label: "Plaza Perú", lat: -36.9, lng: -73.0, kind: "place" as const, hint: "Parque" };
    const result = mergePlaces([[b, a], [dup]], "mall");
    expect(result.map((p) => p.label)).toEqual(["Mall Plaza, Concepción", "Plaza Perú"]);
  });
});
