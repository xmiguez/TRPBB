import { describe, expect, it } from "vitest";
import { placesFromMapbox, type MapboxFeature } from "@/lib/mapbox-geocode";

function feature(partial: MapboxFeature): MapboxFeature {
  return partial;
}

describe("placesFromMapbox", () => {
  const parsed = { street: "O'Higgins", number: "525", city: "Concepción" };

  it("keeps a rooftop match in the asked commune ahead of another commune", () => {
    const places = placesFromMapbox(
      [
        feature({
          geometry: { coordinates: [-73.116, -36.74] },
          properties: {
            feature_type: "address",
            name: "O'Higgins 525",
            full_address: "O'Higgins 525, Penco, Chile",
            coordinates: { accuracy: "point" },
            match_code: { address_number: "matched", street: "matched" },
            context: { place: { name: "Penco" } },
          },
        }),
        feature({
          geometry: { coordinates: [-73.050, -36.827] },
          properties: {
            feature_type: "address",
            name: "O'Higgins 525",
            full_address: "O'Higgins 525, Concepción, Chile",
            coordinates: { accuracy: "rooftop" },
            match_code: { address_number: "matched", street: "matched" },
            context: { place: { name: "Concepción" } },
          },
        }),
      ],
      parsed
    );

    expect(places.map((place) => place.label)).toEqual([
      "O'Higgins 525, Concepción",
      "O'Higgins 525, Penco",
    ]);
    expect(places[0]?.precision).toBe("exact");
    expect(places[0]?.id.startsWith("mbx:")).toBe(true);
  });

  it("drops a different street and a number that only shares digits", () => {
    const places = placesFromMapbox(
      [
        feature({
          geometry: { coordinates: [-73.06, -36.83] },
          properties: {
            feature_type: "address",
            name: "Colón 500",
            coordinates: { accuracy: "rooftop" },
            match_code: { address_number: "matched", street: "matched" },
            context: { place: { name: "Concepción" } },
          },
        }),
        feature({
          geometry: { coordinates: [-73.05, -36.82] },
          properties: {
            feature_type: "address",
            name: "Colo Colo 5000",
            coordinates: { accuracy: "interpolated" },
            match_code: { address_number: "plausible", street: "matched" },
            context: { place: { name: "Concepción" } },
          },
        }),
      ],
      { street: "Colo Colo", number: "500", city: "Concepción" }
    );
    expect(places).toEqual([]);
  });

  it("keeps the street when that commune has no house number", () => {
    const places = placesFromMapbox(
      [
        feature({
          geometry: { coordinates: [-73.093, -36.84] },
          properties: {
            feature_type: "street",
            name: "Colo Colo",
            context: { place: { name: "San Pedro de la Paz" } },
          },
        }),
        feature({
          geometry: { coordinates: [-73.057, -36.812] },
          properties: {
            feature_type: "address",
            name: "Colo Colo 500",
            coordinates: { accuracy: "interpolated" },
            match_code: { address_number: "plausible", street: "matched" },
            context: { place: { name: "Concepción" } },
          },
        }),
      ],
      { street: "Colo Colo", number: "500", city: "San Pedro de la Paz" }
    );

    expect(places.map((place) => place.kind)).toEqual(["street", "address"]);
    expect(places[0]?.hint).toBe("Calle · sin número exacto");
    expect(places[1]?.precision).toBe("interpolated");
  });

  it("ignores hits outside Gran Concepción", () => {
    const places = placesFromMapbox(
      [
        feature({
          geometry: { coordinates: [-72.94, -41.47] },
          properties: {
            feature_type: "address",
            name: "Paicaví 1500",
            coordinates: { accuracy: "rooftop" },
            match_code: { address_number: "matched", street: "matched" },
            context: { place: { name: "Puerto Montt" } },
          },
        }),
      ],
      { street: "Paicaví", number: "1500", city: null }
    );
    expect(places).toEqual([]);
  });
});
