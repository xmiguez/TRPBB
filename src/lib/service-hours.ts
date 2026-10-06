import { BUS_LINES } from "@/lib/routes";
import { trainSchedule } from "@/lib/scheduled-trains";

export type ServiceWindow = { days: number[]; start: number; end: number };

export type ServiceStatus =
  | { state: "unknown" }
  | { state: "open"; closesAt: string; closingSoon: boolean }
  | { state: "closed"; opensAt: string; when: "today" | "tomorrow" | "later"; day: number };

const DAY_GROUPS: Record<string, number[]> = {
  "Lun–Vie": [1, 2, 3, 4, 5],
  Sáb: [6],
  Dom: [0],
};
const DAY_NAMES = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const CLOSING_SOON_MIN = 30;
const TIME_ZONE = "America/Santiago";
const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function toMinutes(text: string) {
  const [hours, minutes] = text.split(":").map(Number);
  return hours * 60 + minutes;
}

function formatMinutes(total: number) {
  const wrapped = ((total % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

/** Parses "Lun–Vie 06:00–21:00 · Sáb 07:00–20:30" as published in the GTFS feed. */
export function parseSchedule(text: string): ServiceWindow[] {
  const windows: ServiceWindow[] = [];
  for (const part of text.split("·")) {
    const match = part.trim().match(/^(Lun–Vie|Sáb|Dom)\s+(\d{1,2}:\d{2})–(\d{1,2}:\d{2})$/);
    if (!match) continue;
    windows.push({ days: DAY_GROUPS[match[1]], start: toMinutes(match[2]), end: toMinutes(match[3]) });
  }
  return windows;
}

export function chileClock(date: Date) {
  const parts = Object.fromEntries(clock.formatToParts(date).map((part) => [part.type, part.value]));
  return {
    day: WEEKDAY_INDEX[parts.weekday] ?? 0,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export function serviceStatus(schedule: string, date: Date = new Date()): ServiceStatus {
  const windows = parseSchedule(schedule);
  if (windows.length === 0) return { state: "unknown" };

  const { day, minutes } = chileClock(date);

  for (const window of windows) {
    // A window whose end is before its start runs past midnight.
    const overnight = window.end <= window.start;
    const startsToday = window.days.includes(day) && minutes >= window.start;
    const continuesFromYesterday = overnight && window.days.includes((day + 6) % 7) && minutes < window.end;
    if (startsToday && (overnight || minutes < window.end)) {
      const left = overnight ? window.end + 1440 - minutes : window.end - minutes;
      return { state: "open", closesAt: formatMinutes(window.end), closingSoon: left <= CLOSING_SOON_MIN };
    }
    if (continuesFromYesterday) {
      return {
        state: "open",
        closesAt: formatMinutes(window.end),
        closingSoon: window.end - minutes <= CLOSING_SOON_MIN,
      };
    }
  }

  for (let ahead = 0; ahead < 7; ahead += 1) {
    const targetDay = (day + ahead) % 7;
    const starts = windows
      .filter((window) => window.days.includes(targetDay) && (ahead > 0 || window.start > minutes))
      .map((window) => window.start)
      .sort((a, b) => a - b);
    if (starts.length > 0) {
      return {
        state: "closed",
        opensAt: formatMinutes(starts[0]),
        when: ahead === 0 ? "today" : ahead === 1 ? "tomorrow" : "later",
        day: targetDay,
      };
    }
  }
  return { state: "unknown" };
}

export function describeStatus(status: ServiceStatus) {
  if (status.state === "open") {
    return status.closingSoon ? `Último servicio ~${status.closesAt}` : `En servicio hasta las ${status.closesAt}`;
  }
  if (status.state === "closed") {
    const when =
      status.when === "today" ? "hoy" : status.when === "tomorrow" ? "mañana" : DAY_NAMES[status.day];
    return `Fuera de horario · parte ${when} ${status.opensAt}`;
  }
  return null;
}

const scheduleByService = new Map<string, string>();
for (const line of BUS_LINES) {
  for (const variant of line.variants) {
    // The line-wide text published for trains is approximate; the timetable has the real first and last trains.
    const real = line.mode === "train" ? trainSchedule(variant.id) : null;
    scheduleByService.set(variant.id, real ?? variant.schedule);
  }
}

export function scheduleOfService(serviceId: string) {
  return scheduleByService.get(serviceId) ?? "";
}

export function serviceStatusOf(serviceId: string, date: Date = new Date()) {
  return serviceStatus(scheduleOfService(serviceId), date);
}
