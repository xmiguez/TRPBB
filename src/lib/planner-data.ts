import plannerIndex from "@/data/planner-index.json";
import osmStops from "@/data/osm-stops.json";
import osmStopServices from "@/data/osm-stop-services.json";
import { locateOnPath } from "@/lib/predict-bus";
import { pathIndexForService } from "@/lib/service-paths";

export type StopTuple = [string, string, number, number];

export type PlannerService = {
  id: string;
  code: string;
  direction: "I" | "R";
  headsign: string;
  color: string;
  stops: number[];
  mode?: "train";
};

const ON_PATH_M = 20;
const DUP_ALONG_M = 25;

/**
 * GTFS stop sequences plus OSM paraderos that sit on the same road path, so the
 * planner can board, alight and change at the intermediate stops the feed skipped.
 */
export function withOsmStops(base: { stops: StopTuple[]; services: PlannerService[] }) {
  const stops: StopTuple[] = [...base.stops];
  const services = base.services.map((service) => ({ ...service, stops: [...service.stops] }));
  const osmIndex = new Map<string, number>();
  const linked = osmStopServices as Record<string, string[]>;

  for (const stop of osmStops as StopTuple[]) {
    if ((linked[stop[0]] ?? []).length === 0) continue;
    osmIndex.set(stop[0], stops.length);
    stops.push(stop);
  }

  const byId = new Map(services.map((service) => [service.id, service]));
  const extras = new Map<string, number[]>();
  for (const [stopId, serviceIds] of Object.entries(linked)) {
    const stopIndex = osmIndex.get(stopId);
    if (stopIndex == null) continue;
    for (const serviceId of serviceIds) {
      const list = extras.get(serviceId);
      if (list) list.push(stopIndex);
      else extras.set(serviceId, [stopIndex]);
    }
  }

  for (const [serviceId, added] of extras) {
    const service = byId.get(serviceId);
    const path = pathIndexForService(serviceId);
    if (!service || !path) continue;

    const alongOf = (stopIndex: number) =>
      locateOnPath(path, { lat: stops[stopIndex][2], lng: stops[stopIndex][3] });

    const known = service.stops
      .map((stopIndex) => ({ stopIndex, ...alongOf(stopIndex) }))
      .sort((a, b) => a.along - b.along);
    const extra = added
      .map((stopIndex) => ({ stopIndex, ...alongOf(stopIndex) }))
      .filter((item) => item.dist <= ON_PATH_M)
      .sort((a, b) => a.along - b.along);

    const merged: number[] = [];
    let i = 0;
    let j = 0;
    while (i < known.length || j < extra.length) {
      const nextKnown = known[i];
      const nextExtra = extra[j];
      if (!nextExtra) {
        merged.push(nextKnown.stopIndex);
        i += 1;
        continue;
      }
      if (!nextKnown) {
        merged.push(nextExtra.stopIndex);
        j += 1;
        continue;
      }
      if (Math.abs(nextExtra.along - nextKnown.along) <= DUP_ALONG_M) {
        j += 1;
        continue;
      }
      if (nextExtra.along < nextKnown.along) {
        merged.push(nextExtra.stopIndex);
        j += 1;
      } else {
        merged.push(nextKnown.stopIndex);
        i += 1;
      }
    }
    service.stops = merged;
  }

  return { stops, services };
}

export const plannerBase = withOsmStops(
  plannerIndex as { stops: StopTuple[]; services: PlannerService[] }
);
