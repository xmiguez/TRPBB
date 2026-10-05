export type Coordinates = {
  lat: number;
  lng: number;
};

export type RouteStop = {
  id: string;
  name: string;
  coordinates: Coordinates;
};

export type RouteVariant = {
  id: string;
  code: string;
  name: string;
  origin: string;
  destination: string;
  schedule: string;
  path: Coordinates[];
  landmarks: RouteStop[];
};

export type BusLine = {
  id: string;
  code: string;
  name: string;
  operator: string;
  color: string;
  /** "train" lines have a fixed timetable and no GPS feed. */
  mode?: "bus" | "train";
  variants: RouteVariant[];
};

export type LiveBus = {
  plate: string;
  lat: number;
  lng: number;
  bearing: number;
  seenAt: string;
  direction: "I" | "R";
  code?: string;
  color?: string;
  lineId?: string;
  operator?: string;
  /** Position derived from the timetable, not from a GPS fix. */
  estimated?: boolean;
};

export type LiveBusStatus = "idle" | "loading" | "live" | "error";

export type TripMapPath = {
  color: string;
  points: Coordinates[];
  walk?: boolean;
};

export type TripMapPin = {
  lat: number;
  lng: number;
  label: string;
  color: string;
  mark?: "letter" | "chip";
};
