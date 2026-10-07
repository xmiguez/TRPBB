import { track as vercelTrack } from "@vercel/analytics";

type EventName = "trip_planned" | "trip_shared" | "trip_started" | "arrival_alert_set" | "nearby_stops_opened" | "report_sent";

/** Product analytics that never throws, so a blocked script cannot break a feature. */
export function track(event: EventName, data?: Record<string, string | number | boolean>) {
  try {
    vercelTrack(event, data);
  } catch {
    // Analytics are best-effort.
  }
}
