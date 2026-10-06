import type { TripPlace } from "@/lib/plan-trip";
import type { NominatimPlace } from "@/lib/nominatim-label";

const POI_CLASSES = new Set([
  "amenity",
  "shop",
  "tourism",
  "leisure",
  "office",
  "craft",
  "healthcare",
  "railway",
  "aeroway",
  "historic",
  "building",
  "man_made",
  "sport",
  "emergency",
]);

const AMENITY: Record<string, string> = {
  restaurant: "Restaurante",
  cafe: "Café",
  fast_food: "Comida rápida",
  food_court: "Patio de comidas",
  bar: "Bar",
  pub: "Pub",
  ice_cream: "Heladería",
  bank: "Banco",
  atm: "Cajero automático",
  pharmacy: "Farmacia",
  hospital: "Hospital",
  clinic: "Clínica",
  doctors: "Consulta médica",
  dentist: "Dentista",
  school: "Colegio",
  kindergarten: "Jardín infantil",
  college: "Instituto",
  university: "Universidad",
  library: "Biblioteca",
  cinema: "Cine",
  theatre: "Teatro",
  nightclub: "Discoteca",
  fuel: "Bencinera",
  parking: "Estacionamiento",
  police: "Carabineros",
  fire_station: "Bomberos",
  post_office: "Correos",
  townhall: "Municipalidad",
  courthouse: "Tribunal",
  place_of_worship: "Iglesia",
  marketplace: "Mercado",
  bus_station: "Terminal de buses",
  car_wash: "Lavado de autos",
  community_centre: "Centro comunitario",
  gym: "Gimnasio",
};

const SHOP: Record<string, string> = {
  supermarket: "Supermercado",
  mall: "Centro comercial",
  department_store: "Multitienda",
  convenience: "Minimarket",
  bakery: "Panadería",
  butcher: "Carnicería",
  clothes: "Tienda de ropa",
  shoes: "Zapatería",
  hardware: "Ferretería",
  doityourself: "Mejoramiento del hogar",
  electronics: "Electrónica",
  mobile_phone: "Telefonía",
  computer: "Computación",
  books: "Librería",
  stationery: "Papelería",
  hairdresser: "Peluquería",
  beauty: "Belleza",
  car_repair: "Taller mecánico",
  car: "Automotora",
  furniture: "Mueblería",
  greengrocer: "Verdulería",
  chemist: "Perfumería",
  optician: "Óptica",
  jewelry: "Joyería",
  pet: "Mascotas",
  florist: "Florería",
  kiosk: "Kiosco",
  alcohol: "Botillería",
  laundry: "Lavandería",
};

const TOURISM: Record<string, string> = {
  hotel: "Hotel",
  hostel: "Hostal",
  guest_house: "Residencial",
  motel: "Motel",
  museum: "Museo",
  attraction: "Atracción turística",
  viewpoint: "Mirador",
  gallery: "Galería",
  information: "Información turística",
};

const LEISURE: Record<string, string> = {
  park: "Parque",
  stadium: "Estadio",
  fitness_centre: "Gimnasio",
  sports_centre: "Centro deportivo",
  playground: "Plaza de juegos",
  garden: "Jardín",
  pitch: "Cancha",
  swimming_pool: "Piscina",
};

function lookup(table: Record<string, string>, value: string | undefined, fallback: string) {
  return (value && table[value]) || fallback;
}

/** Spanish category of an OSM tag pair, or null when it is not something a person would search for. */
export function categoryLabel(key: string | undefined, value: string | undefined): string | null {
  switch (key) {
    case "amenity":
      return lookup(AMENITY, value, "Lugar");
    case "shop":
      return lookup(SHOP, value, "Tienda");
    case "tourism":
      return lookup(TOURISM, value, "Turismo");
    case "leisure":
      return lookup(LEISURE, value, "Recreación");
    case "office":
      return "Oficina";
    case "craft":
      return "Taller";
    case "healthcare":
      return "Salud";
    case "railway":
      return value === "station" || value === "halt" ? "Estación de tren" : null;
    case "aeroway":
      return "Aeropuerto";
    case "historic":
      return "Sitio histórico";
    case "building":
      return "Edificio";
    case "man_made":
    case "sport":
    case "emergency":
      return "Lugar";
    default:
      return null;
  }
}

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function joinHint(category: string | null, area: string | undefined) {
  return [category, area].filter(Boolean).join(" · ") || "Lugar";
}

type NamedNominatim = NominatimPlace & { name?: string; category?: string };

/** A named business or landmark from a Nominatim result, or null when it is a plain address/street. */
export function nominatimPoi(item: NamedNominatim): TripPlace | null {
  const name = item.name?.trim();
  const key = item.category ?? item.class;
  if (!name || !key || !POI_CLASSES.has(key)) return null;
  const category = categoryLabel(key, item.type);
  if (!category) return null;
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const address = item.address ?? {};
  const commune = address.city || address.town || address.municipality || "";
  const area = address.neighbourhood || address.suburb || "";
  const street = [address.road, address.house_number].filter(Boolean).join(" ");
  const where = [street || area, commune].filter(Boolean).join(", ");
  return {
    id: `poi:${item.place_id ?? fold(name)}:${lat.toFixed(5)},${lng.toFixed(5)}`,
    label: commune && !fold(name).includes(fold(commune)) ? `${name}, ${commune}` : name,
    lat,
    lng,
    kind: "place",
    hint: joinHint(category, where),
  };
}

export type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
  };
};

/** Converts a Photon (komoot) feature into a place; skips boundaries, roads and unnamed things. */
export function photonPlace(feature: PhotonFeature): TripPlace | null {
  const [lngRaw, latRaw] = feature.geometry?.coordinates ?? [];
  const props = feature.properties;
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!props || latRaw == null || lngRaw == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }

  const commune = props.city || props.county || "";
  const area = props.district || props.locality || "";
  const idBase = `${props.osm_type ?? "x"}${props.osm_id ?? ""}`;
  const at = `${lat.toFixed(5)},${lng.toFixed(5)}`;

  if (props.housenumber && props.street) {
    const label = [`${props.street} ${props.housenumber}`, commune].filter(Boolean).join(", ");
    return {
      id: `place:photon:${idBase}:${at}`,
      label,
      lat,
      lng,
      kind: "address",
      hint: "Dirección",
      precision: "exact",
    };
  }

  const name = props.name?.trim();
  if (!name) return null;

  if (props.osm_key === "highway") {
    return {
      id: `place:photon:${idBase}:${at}`,
      label: [name, commune].filter(Boolean).join(", "),
      lat,
      lng,
      kind: "street",
      hint: "Calle",
    };
  }

  const category = categoryLabel(props.osm_key, props.osm_value);
  if (!category) {
    if (props.osm_key === "place" || props.osm_key === "boundary") {
      return {
        id: `place:photon:${idBase}:${at}`,
        label: [name, commune && fold(commune) !== fold(name) ? commune : ""].filter(Boolean).join(", "),
        lat,
        lng,
        kind: "place",
        hint: props.osm_value === "suburb" || props.osm_value === "neighbourhood" ? "Barrio" : "Zona",
      };
    }
    return null;
  }

  const where = [props.street ? `${props.street}${props.housenumber ? ` ${props.housenumber}` : ""}` : area, commune]
    .filter(Boolean)
    .join(", ");
  return {
    id: `poi:photon:${idBase}:${at}`,
    label: commune && !fold(name).includes(fold(commune)) ? `${name}, ${commune}` : name,
    lat,
    lng,
    kind: "place",
    hint: joinHint(category, where),
  };
}

function metersApart(a: TripPlace, b: TripPlace) {
  const dLat = (a.lat - b.lat) * 111_000;
  const dLng = (a.lng - b.lng) * 111_000 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

function sameThing(a: TripPlace, b: TripPlace) {
  const nameA = fold(a.label.split(",")[0]);
  const nameB = fold(b.label.split(",")[0]);
  if (nameA !== nameB && !nameA.includes(nameB) && !nameB.includes(nameA)) return false;
  return metersApart(a, b) < 250;
}

function matchScore(place: TripPlace, wanted: string) {
  const name = fold(place.label.split(",")[0]);
  if (name === wanted) return 0;
  if (name.startsWith(wanted)) return 1;
  if (name.split(/\s+/).some((word) => word.startsWith(wanted))) return 2;
  if (name.includes(wanted)) return 3;
  return 4;
}

/**
 * Interleaves the sources (each is already relevance-ordered), drops the same
 * place seen twice and lifts names that match what was typed.
 */
export function mergePlaces(sources: TripPlace[][], query: string, limit = 10): TripPlace[] {
  const wanted = fold(query).replace(/\s+/g, " ").trim();
  const merged: TripPlace[] = [];
  const longest = Math.max(0, ...sources.map((source) => source.length));
  for (let index = 0; index < longest; index += 1) {
    for (const source of sources) {
      const place = source[index];
      if (!place) continue;
      const twin = merged.findIndex((item) => sameThing(item, place));
      if (twin === -1) {
        merged.push(place);
      } else if (merged[twin].kind !== "place" && place.kind === "place") {
        merged[twin] = place;
      } else if (merged[twin].hint === "Lugar" && place.hint && place.hint !== "Lugar") {
        merged[twin] = place;
      }
    }
  }
  return merged
    .map((place, order) => ({ place, order, score: matchScore(place, wanted) }))
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .slice(0, limit)
    .map((item) => item.place);
}
