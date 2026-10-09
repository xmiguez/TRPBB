"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, BellRing, Flag, X } from "lucide-react";
import { ReportForm, reportsAvailable } from "@/components/transit/report-form";
import type { MapStop } from "@/lib/map-stops";
import { alertsSupported, ensureAlertPermission, showArrivalAlert } from "@/lib/arrival-alerts";
import {
  activeWatchesAt,
  cancelArrivalWatch,
  createArrivalWatch,
  pushSupported,
  subscribeDevice,
} from "@/lib/push";
import { track } from "@/lib/track";
import { stationPassages, trainStationName } from "@/lib/scheduled-trains";
import { arrivalsAtStop, formatEta } from "@/lib/stop-eta";
import type { LiveBus } from "@/lib/types";
import { useStopBuses, type StopBuses } from "@/lib/use-stop-buses";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

const ALERT_WITHIN_S = 180;
const SHOWN_ARRIVALS = 3;

type StopPanelProps = {
  stop: MapStop;
  onClose: () => void;
  onSelectLine: (lineId: string, variantId: string) => void;
  onPlanFromBus?: (bus: LiveBus) => void;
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
  "pointer-events-auto absolute z-[500] flex w-auto flex-col overflow-hidden rounded-2xl border border-border/50 bg-background/80 shadow-sm backdrop-blur-xl transition-[bottom] duration-200 max-md:right-16 max-md:bottom-[calc(var(--sheet-h,0px)+0.75rem)] max-md:left-3 max-md:max-h-[min(40dvh,calc(100%-var(--sheet-h,0px)-5rem))] md:top-3 md:right-3 md:max-h-[min(24rem,calc(100%-6rem))] md:w-[min(20rem,calc(100%-1.5rem))]";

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

function BusStopPanel({ stop, onClose, onSelectLine, onPlanFromBus, live: liveProp }: StopPanelProps) {
  const lines = stop.lines;
  const [watched, setWatched] = useState<ReadonlySet<string>>(() => new Set());
  const [alertNotice, setAlertNotice] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [serverWatches, setServerWatches] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const remoteAlerts = pushSupported();

  useEffect(() => {
    if (!remoteAlerts) return;
    let cancelled = false;
    void activeWatchesAt(stop.id).then((found) => {
      if (!cancelled) setServerWatches(found);
    });
    return () => {
      cancelled = true;
    };
  }, [remoteAlerts, stop.id]);
  const now = useNow(1_000);
  const profiles = useSpeedProfiles(lines.map((line) => line.serviceId));

  const handleData = useCallback(
    (data: Record<string, LiveBus[]>) => {
      if (watched.size === 0) return;
      const fired: string[] = [];
      for (const line of lines) {
        if (!watched.has(line.serviceId)) continue;
        const first = arrivalsAtStop(line, stop, data[line.serviceId] ?? [], Date.now(), profiles[line.serviceId])[0];
        if (!first || first.seconds > ALERT_WITHIN_S) continue;
        fired.push(line.serviceId);
        void showArrivalAlert(
          `Micro ${line.code} llegando`,
          `${first.plate} ${formatEta(first.seconds)} de ${stop.name}`
        );
      }
      if (fired.length > 0) {
        setWatched((current) => new Set([...current].filter((id) => !fired.includes(id))));
      }
    },
    [lines, profiles, stop, watched]
  );
  const fetched = useStopBuses(liveProp ? [] : lines, handleData);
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

  useEffect(() => {
    if (!liveProp || liveProp.status !== "live") return;
    const timer = window.setTimeout(() => handleData(liveProp.buses), 0);
    return () => window.clearTimeout(timer);
  }, [handleData, liveProp]);

  const toggleRemoteWatch = async (serviceId: string) => {
    const existing = serverWatches[serviceId];
    if (existing) {
      setServerWatches((current) => {
        const rest = { ...current };
        delete rest[serviceId];
        return rest;
      });
      await cancelArrivalWatch(existing);
      setAlertNotice("Aviso cancelado.");
      return true;
    }
    if (!(await ensureAlertPermission())) {
      setAlertNotice("Activa las notificaciones del navegador para recibir avisos.");
      return true;
    }
    try {
      if (!(await subscribeDevice())) return false;
      const id = await createArrivalWatch(serviceId, stop.id);
      if (!id) return false;
      setServerWatches((current) => ({ ...current, [serviceId]: id }));
      track("arrival_alert_set", { line: serviceId.split("-")[0], remote: true });
      setAlertNotice("Te avisaremos cuando falten unos 3 min, aunque cierres la app.");
      return true;
    } catch {
      return false;
    }
  };

  const toggleWatch = async (serviceId: string) => {
    if (pending.has(serviceId)) return;
    setPending((current) => new Set(current).add(serviceId));
    try {
      if (remoteAlerts && (await toggleRemoteWatch(serviceId))) return;
      if (watched.has(serviceId)) {
        setWatched((current) => new Set([...current].filter((id) => id !== serviceId)));
        setAlertNotice("Aviso cancelado.");
        return;
      }
      if (!(await ensureAlertPermission())) {
        setAlertNotice("Activa las notificaciones del navegador para recibir avisos.");
        return;
      }
      track("arrival_alert_set", { line: serviceId.split("-")[0] });
      setAlertNotice(
        remoteAlerts
          ? "No se pudo activar el aviso en segundo plano. Te avisaremos a los 3 min solo mientras esta página siga abierta."
          : "Te avisaremos cuando falten unos 3 min. Mantén esta página abierta."
      );
      setWatched((current) => new Set(current).add(serviceId));
    } finally {
      setPending((current) => {
        const rest = new Set(current);
        rest.delete(serviceId);
        return rest;
      });
    }
  };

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
                : `${listedLines.length} ${listedLines.length === 1 ? "recorrido" : "recorridos"}${
                    onPlanFromBus ? " · toca una patente para planificar" : ""
                  }`}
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
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {stop.lines.length === 0 ? (
          <li className="px-1 py-3 text-sm text-muted-foreground">
            Este paradero no tiene recorridos cargados.
          </li>
        ) : (
          listedLines.map(({ line, arrivals }) => {
            const isWatched = watched.has(line.serviceId) || Boolean(serverWatches[line.serviceId]);
            return (
              <li key={line.serviceId} className="flex items-start gap-1">
                <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-md px-1.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => onSelectLine(`line-${line.code}`, line.serviceId)}
                    className="flex items-center gap-1.5 rounded-md text-left transition-colors duration-200 hover:bg-muted"
                  >
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-white"
                      style={{ backgroundColor: line.color }}
                    >
                      {line.code}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {line.direction === "I" ? "Ida" : "Vuelta"} · {line.headsign}
                    </span>
                  </button>
                  <span className="flex flex-wrap gap-1">
                    {arrivals.length > 0 ? (
                      arrivals.slice(0, SHOWN_ARRIVALS).map((arrival) => {
                        const liveBus = (live.buses[line.serviceId] ?? []).find(
                          (item) => item.plate === arrival.plate
                        );
                        const label = `${arrival.plate} · ${formatEta(arrival.seconds)}`;
                        if (!onPlanFromBus || !liveBus) {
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
                              onPlanFromBus({
                                ...liveBus,
                                code: liveBus.code ?? line.code,
                                color: liveBus.color ?? line.color,
                                lineId: liveBus.lineId ?? `line-${line.code}`,
                                direction: liveBus.direction ?? line.direction,
                              })
                            }
                            aria-label={`Planificar desde ${arrival.plate}`}
                            className="rounded-md bg-foreground px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-background transition-opacity hover:opacity-80"
                          >
                            {label}
                          </button>
                        );
                      })
                    ) : live.status === "loading" || live.status === "idle" ? (
                      <span className="text-[11px] text-muted-foreground">Buscando micros…</span>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        Ninguna micro se acerca
                      </span>
                    )}
                  </span>
                </div>
                {alertsSupported() && (
                  <button
                    type="button"
                    onClick={() => void toggleWatch(line.serviceId)}
                    aria-pressed={isWatched}
                    aria-busy={pending.has(line.serviceId)}
                    aria-label={
                      isWatched
                        ? `Cancelar aviso de la ${line.code}`
                        : `Avisarme cuando llegue la ${line.code}`
                    }
                    className={cn(
                      "mt-1 flex flex-col items-center gap-0.5 rounded-md p-1.5 transition-colors duration-200 hover:bg-muted max-md:p-2.5",
                      isWatched ? "bg-foreground/10 text-foreground" : "text-muted-foreground",
                      pending.has(line.serviceId) && "animate-pulse"
                    )}
                  >
                    {isWatched ? <BellRing className="size-3.5" /> : <Bell className="size-3.5" />}
                    {isWatched && <span className="text-[9px] font-semibold leading-none">Activo</span>}
                  </button>
                )}
              </li>
            );
          })
        )}
      </ul>
      {alertNotice && (
        <p className="border-t border-border/70 px-3 py-2 text-[11px] text-muted-foreground">
          {alertNotice}
        </p>
      )}
    </section>
  );
}
