import { findStop } from "@/lib/map-stops";
import { arrivalsAtStop, formatEta } from "@/lib/stop-eta";
import type { LiveBus } from "@/lib/types";

export type ArrivalWatch = {
  id: string;
  user_id: string;
  service_id: string;
  stop_id: string;
  notify_within_s: number;
};

export type DueAlert = {
  watch: ArrivalWatch;
  title: string;
  body: string;
  url: string;
};

/** Watches whose nearest bus is now within the requested time of the stop. */
export function dueAlerts(
  watches: ArrivalWatch[],
  busesOf: (serviceId: string) => LiveBus[],
  now = Date.now()
): DueAlert[] {
  const due: DueAlert[] = [];
  for (const watch of watches) {
    const stop = findStop(watch.stop_id);
    const line = stop?.lines.find((item) => item.serviceId === watch.service_id);
    if (!stop || !line) continue;

    const first = arrivalsAtStop(line, stop, busesOf(watch.service_id), now)[0];
    if (!first || first.seconds > watch.notify_within_s) continue;

    due.push({
      watch,
      title: `Micro ${line.code} llegando`,
      body: `${first.plate} ${formatEta(first.seconds)} de ${stop.name}`,
      url: `/?stop=${encodeURIComponent(stop.id)}`,
    });
  }
  return due;
}
