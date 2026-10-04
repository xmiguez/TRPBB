import { visitsOfStop, type MapStop, type StopLine } from "@/lib/map-stops";
import { approachSpeed, type SpeedProfile } from "@/lib/learned-speed";
import { busEtaSeconds, metersUntilBoard } from "@/lib/plan-trip";
import type { LiveBus } from "@/lib/types";

const DEFAULT_BUS_MPS = 5.5;

export type StopArrival = {
  plate: string;
  seconds: number;
  meters: number;
};

/** Buses of `line` that have not yet passed `stop`, soonest first. */
export function arrivalsAtStop(
  line: StopLine,
  stop: MapStop,
  buses: LiveBus[],
  now = Date.now(),
  profile?: SpeedProfile
): StopArrival[] {
  const visits = visitsOfStop(line.serviceId, stop.id);
  if (visits.length === 0) return [];

  const speed = approachSpeed(profile, DEFAULT_BUS_MPS);
  const arrivals: StopArrival[] = [];
  for (const bus of buses) {
    let nearest: number | null = null;
    for (const seq of visits) {
      const meters = metersUntilBoard(line.serviceId, seq, bus);
      if (meters != null && (nearest == null || meters < nearest)) nearest = meters;
    }
    if (nearest == null) continue;
    arrivals.push({
      plate: bus.plate,
      meters: Math.round(nearest),
      seconds: Math.round(busEtaSeconds(nearest, bus.seenAt, now, speed)),
    });
  }
  return arrivals.sort((a, b) => a.seconds - b.seconds);
}

export function formatEta(seconds: number) {
  if (seconds < 45) return "llegando";
  const minutes = Math.round(seconds / 60);
  return minutes <= 1 ? "1 min" : `${minutes} min`;
}
