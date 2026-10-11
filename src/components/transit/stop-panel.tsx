"use client";

import { useMemo, useState } from "react";
import { Flag, X } from "lucide-react";
import { ReportForm, reportsAvailable } from "@/components/transit/report-form";
import type { MapStop } from "@/lib/map-stops";
import { operatorForLine } from "@/lib/operators";
import { stationPassages, trainStationName } from "@/lib/scheduled-trains";
import { arrivalsAtStop, formatEta } from "@/lib/stop-eta";
import { useStopBuses, type StopBuses } from "@/lib/use-stop-buses";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import { useNow } from "@/lib/use-now";

const SHOWN_ARRIVALS = 3;

type StopPanelProps = {
  stop: MapStop;
  onClose: () => void;
  onSelectLine: (lineId: string, variantId: string, plate?: string) => void;
  live?: StopBuses;
};

export function StopPanel(props: StopPanelProps) {
  if (trainStationName(props.stop.id)) {
    return <StationPanel stop={props.stop} onClose={props.onClose} />;
  }
  return <BusStopPanel {...props} />;
}

// On phones the card sits above the bottom sheet and leaves room for the map buttons on the right.
const PANEL_CLASS =
  "pointer-events-auto absolute z-[500] flex w-auto flex-col overflow-hidden rounded-2xl border border-border/50 bg-background/80 shadow-sm backdrop-blur-xl transition-[bottom] duration-200 max-md:right-[4.75rem] max-md:bottom-[max(calc(var(--sheet-h,0px)+0.75rem),calc(4.5rem+env(safe-area-inset-bottom)))] max-md:left-3 max-md:max-h-[min(13.25rem,calc(100%-var(--sheet-h,0px)-4.5rem))] md:top-3 md:right-3 md:max-h-[min(24rem,calc(100%-6rem))] md:w-[min(20rem,calc(100%-1.5rem))]";

const timeFormat = new Intl.DateTimeFormat("es-CL", {
  timeZone: "America/Santiago",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function StationPanel({ stop, onClose }: { stop: MapStop; onClose: () => void }) {
  const now = useNow(10_000);
  const passages = useMemo(() => stationPassages(stop.id, now, 8), [now, stop.id]);

  return (
    <section className={PANEL_CLASS}>
      <header className="flex items-start gap-2 px-3 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium leading-snug">{stop.name}</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Próximos trenes · itinerario oficial
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar estación"
          className="rounded-md p-1 text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground max-md:p-2"
        >
          <X className="size-4" />
        </button>
      </header>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {passages.length === 0 ? (
          <li className="px-1 py-3 text-sm text-muted-foreground">
            No hay más trenes hoy en esta estación.
          </li>
        ) : (
          passages.map((passage) => {
            const next = passage.arrivalAt ?? passage.departureAt ?? now;
            const minutes = Math.max(0, Math.round((next - now) / 60_000));
            return (
              <li
                key={`${passage.lineCode}-${passage.direction}-${next}`}
                className="flex items-center gap-2 rounded-md px-1.5 py-1.5"
              >
                <span
                  className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-white"
                  style={{ backgroundColor: passage.color }}
                >
                  {passage.lineCode}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs">Hacia {passage.headsign}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {[
                      passage.arrivalAt != null && `Llega ${timeFormat.format(passage.arrivalAt)}`,
                      passage.departureAt != null && `Sale ${timeFormat.format(passage.departureAt)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="rounded-md bg-foreground px-1.5 py-0.5 text-[10px] font-semibold text-background">
                  {minutes < 1 ? "ahora" : `${minutes} min`}
                </span>
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}

function BusStopPanel({ stop, onClose, onSelectLine, live: liveProp }: StopPanelProps) {
  const lines = stop.lines;
  const [reporting, setReporting] = useState(false);
  const now = useNow(1_000);
  const profiles = useSpeedProfiles(lines.map((line) => line.serviceId));
  const fetched = useStopBuses(liveProp ? [] : lines);
  const live = liveProp ?? fetched;
  const listedLines = useMemo(() => {
    return lines
      .map((line) => ({
        line,
        arrivals: arrivalsAtStop(line, stop, live.buses[line.serviceId] ?? [], now, profiles[line.serviceId]),
      }))
      .sort((left, right) => {
        const etaLeft = left.arrivals[0]?.seconds ?? Number.POSITIVE_INFINITY;
        const etaRight = right.arrivals[0]?.seconds ?? Number.POSITIVE_INFINITY;
        if (etaLeft !== etaRight) return etaLeft - etaRight;
        return left.line.code.localeCompare(right.line.code, "es", { numeric: true });
      });
  }, [lines, live.buses, now, profiles, stop]);

  return (
    <section className={PANEL_CLASS}>
      <header className="flex items-start gap-2 px-3 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium leading-snug">{stop.name}</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {live.status === "loading" || live.status === "idle"
              ? "Buscando micros…"
              : live.status === "error"
                ? "Sin posición en vivo"
                : `${listedLines.length} ${listedLines.length === 1 ? "recorrido" : "recorridos"}`}
            {live.status === "live" && (
              <span className="hidden md:inline"> · toca una patente para seguirla</span>
            )}
          </p>
        </div>
        {reportsAvailable() && (
          <button
            type="button"
            onClick={() => setReporting((open) => !open)}
            aria-label="Reportar un problema del paradero"
            aria-pressed={reporting}
            className="rounded-md p-1 text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground max-md:p-2"
          >
            <Flag className="size-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar paradero"
          className="rounded-md p-1 text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground max-md:p-2"
        >
          <X className="size-4" />
        </button>
      </header>
      {reporting && (
        <ReportForm
          key={stop.id}
          kinds={["stop_wrong", "bus_missing", "other"]}
          context={{ stopId: stop.id, lat: stop.lat, lng: stop.lng, subject: `Paradero: ${stop.name}` }}
          onClose={() => setReporting(false)}
          className="border-t border-border/40 px-3 py-2"
        />
      )}
      <ul className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1 md:px-2 md:py-2">
        {stop.lines.length === 0 ? (
          <li className="px-1 py-3 text-sm text-muted-foreground">
            Este paradero no tiene recorridos cargados.
          </li>
        ) : (
          listedLines.map(({ line, arrivals }) => {
            return (
              <li key={line.serviceId} className="flex items-start gap-1">
                <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-md px-1 py-1 md:flex-col md:px-1.5 md:py-1.5 max-md:flex-row max-md:items-center max-md:gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectLine(`line-${line.code}`, line.serviceId)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md text-left transition-colors duration-200 hover:bg-muted"
                  >
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-white"
                      style={{ backgroundColor: line.color }}
                    >
                      {line.code}
                    </span>
                    <span className="flex min-w-0 flex-1 items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {line.direction === "I" ? "Ida" : "Vuelta"} · {line.headsign}
                      </span>
                      <span className="hidden max-w-[46%] shrink-0 truncate text-[10px] leading-none text-muted-foreground/55 md:inline">
                        {operatorForLine(line.code)}
                      </span>
                    </span>
                  </button>
                  <span className="flex flex-wrap gap-1 max-md:shrink-0 max-md:flex-nowrap max-md:[&>:nth-child(n+2)]:hidden">
                    {arrivals.length > 0 ? (
                      arrivals.slice(0, SHOWN_ARRIVALS).map((arrival) => {
                        const liveBus = (live.buses[line.serviceId] ?? []).find(
                          (item) => item.plate === arrival.plate
                        );
                        const label = `${arrival.plate} · ${formatEta(arrival.seconds)}`;
                        if (!liveBus) {
                          return (
                            <span
                              key={arrival.plate}
                              className="rounded-md bg-foreground px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-background"
                            >
                              {label}
                            </span>
                          );
                        }
                        return (
                          <button
                            key={arrival.plate}
                            type="button"
                            onClick={() =>
                              onSelectLine(`line-${line.code}`, line.serviceId, arrival.plate)
                            }
                            aria-label={`Ver ${arrival.plate} y su recorrido`}
                            className="rounded-md bg-foreground px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-background transition-opacity hover:opacity-80"
                          >
                            {label}
                          </button>
                        );
                      })
                    ) : live.status === "loading" || live.status === "idle" ? (
                      <span className="text-[11px] text-muted-foreground">Buscando micros…</span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground whitespace-nowrap">
                        <span className="md:hidden">Sin micros cerca</span>
                        <span className="hidden md:inline">Ninguna micro se acerca</span>
                      </span>
                    )}
                  </span>
                </div>
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}
