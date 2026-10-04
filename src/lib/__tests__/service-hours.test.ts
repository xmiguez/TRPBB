import { describe, expect, it } from "vitest";
import { describeStatus, parseSchedule, serviceStatus } from "../service-hours";

const SCHEDULE = "Lun–Vie 06:00–21:00 · Sáb 07:00–20:30 · Dom 08:00–20:00";

// Chile is UTC-3 in summer (Oct–Mar) and UTC-4 in winter; 2026-10-05 is a Monday under UTC-3.
const at = (iso: string) => new Date(iso);

describe("parseSchedule", () => {
  it("reads every day group", () => {
    const windows = parseSchedule(SCHEDULE);
    expect(windows).toHaveLength(3);
    expect(windows[0]).toEqual({ days: [1, 2, 3, 4, 5], start: 360, end: 1260 });
    expect(windows[1].days).toEqual([6]);
    expect(windows[2].days).toEqual([0]);
  });

  it("ignores text it does not understand", () => {
    expect(parseSchedule("Consultar operador")).toEqual([]);
  });
});

describe("serviceStatus", () => {
  it("is open during a weekday window", () => {
    const status = serviceStatus(SCHEDULE, at("2026-10-05T15:00:00Z")); // Mon 12:00
    expect(status).toMatchObject({ state: "open", closesAt: "21:00", closingSoon: false });
  });

  it("flags the last minutes before closing", () => {
    const status = serviceStatus(SCHEDULE, at("2026-10-06T00:00:00Z")); // Mon 21:00
    expect(status.state).toBe("closed");
    const soon = serviceStatus(SCHEDULE, at("2026-10-05T23:45:00Z")); // Mon 20:45
    expect(soon).toMatchObject({ state: "open", closingSoon: true });
  });

  it("reports the next opening the following morning", () => {
    const status = serviceStatus(SCHEDULE, at("2026-10-06T03:00:00Z")); // Tue 00:00
    expect(status).toMatchObject({ state: "closed", opensAt: "06:00", when: "today" });
  });

  it("skips to the weekend schedule on Friday night", () => {
    const status = serviceStatus(SCHEDULE, at("2026-10-10T02:00:00Z")); // Fri 23:00
    expect(status).toMatchObject({ state: "closed", opensAt: "07:00", when: "tomorrow" });
    expect(describeStatus(status)).toBe("Fuera de horario · parte mañana 07:00");
  });

  it("is unknown without a parsable schedule", () => {
    expect(serviceStatus("", at("2026-10-05T15:00:00Z")).state).toBe("unknown");
  });
});
