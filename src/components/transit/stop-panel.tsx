"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Bell, BellRing, Flag, X } from "lucide-react";
import { ReportForm, reportsAvailable } from "@/components/transit/report-form";
import type { MapStop, StopLine } from "@/lib/map-stops";
import { alertsSupported, ensureAlertPermission, showArrivalAlert } from "@/lib/arrival-alerts";
import {
  activeWatchesAt,
  cancelArrivalWatch,
  createArrivalWatch,
  pushSupported,
  subscribeDevice,
} from "@/lib/push";
import { track } from "@/lib/track";
import { serviceStatusOf } from "@/lib/service-hours";
import { arrivalsAtStop, formatEta } from "@/lib/stop-eta";
import type { LiveBus, LiveBusStatus } from "@/lib/types";
import { useLatest } from "@/lib/use-latest";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

const REFRESH_MS = 10_000;
const LIVE_LIMIT = 12;
const ALERT_WITHIN_S = 180;
const SHOWN_ARRIVALS = 3;

type StopPanelProps = {
  stop: MapStop;
  onClose: () => void;
  onSelectLine: (lineId: string, variantId: string) => void;
};

export function StopPanel({ stop, onClose, onSelectLine }: StopPanelProps) {
  const lines = useMemo(() => stop.lines.slice(0, LIVE_LIMIT), [stop]);
  const hidden = Math.max(stop.lines.length - LIVE_LIMIT, 0);
  const [watched, setWatched] = useState<ReadonlySet<string>>(() => new Set());
  const [alertNotice, setAlertNotice] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [serverWatches, setServerWatches] = useState<Record<string, string>>({});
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
  const now = useNow(5_000);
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
  const live = useStopBuses(lines, handleData);

  const toggleRemoteWatch = async (serviceId: string) => {
    const existing = serverWatches[serviceId];
    if (existing) {
      setServerWatches((current) => {
        const rest = { ...current };
        delete rest[serviceId];
        return rest;
      });
      await cancelArrivalWatch(existing);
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
    if (remoteAlerts && (await toggleRemoteWatch(serviceId))) return;
    if (watched.has(serviceId)) {
      setWatched((current) => new Set([...current].filter((id) => id !== serviceId)));
      return;
    }
    if (!(await ensureAlertPermission())) {
      setAlertNotice("Activa las notificaciones del navegador para recibir avisos.");
      return;
    }
    track("arrival_alert_set", { line: serviceId.split("-")[0] });
    setAlertNotice("Te avisaremos cuando falten unos 3 min. Mantén esta página abierta.");
    setWatched((current) => new Set(current).add(serviceId));
  };

  return (
    <section className="pointer-events-auto absolute inset-x-3 top-3 z-[500] flex max-h-[min(24rem,calc(100%-6rem))] w-auto flex-col overflow-hidden rounded-2xl border border-border/50 bg-background/80 shadow-sm backdrop-blur-xl md:top-3 md:right-3 md:left-auto md:w-[min(20rem,calc(100%-1.5rem))] max-md:top-auto max-md:bottom-[calc(7.5rem+env(safe-area-inset-bottom))] max-md:max-h-[40dvh]">
      <header className="flex items-start gap-2 px-3 py-2">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-medium leading-snug">{stop.name}</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {stop.lines.length} {stop.lines.length === 1 ? "recorrido" : "recorridos"}
            {live.status === "loading" ? " · buscando…" : ""}
          </p>
        </div>
        {reportsAvailable() && (
          <button
            type="button"
            onClick={() => setReporting((open) => !open)}
            aria-label="Reportar un problema del paradero"
            aria-pressed={reporting}
            className="rounded-md p-1 text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
          >
            <Flag className="size-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar paradero"
          className="rounded-md p-1 text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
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
          stop.lines.map((line) => {
            const arrivals = arrivalsAtStop(line, stop, live.buses[line.serviceId] ?? [], now, profiles[line.serviceId]);
            const reporting = (live.buses[line.serviceId] ?? []).length;
            const isWatched = watched.has(line.serviceId) || Boolean(serverWatches[line.serviceId]);
            const closed = serviceStatusOf(line.serviceId, new Date(now)).state === "closed";
            return (
              <li key={line.serviceId} className="flex items-start gap-1">
                <button
                  type="button"
                  onClick={() => onSelectLine(`line-${line.code}`, line.serviceId)}
                  className="flex min-w-0 flex-1 flex-col gap-1 rounded-md px-1.5 py-1.5 text-left transition-colors duration-200 hover:bg-muted"
                >
                  <span className="flex items-center gap-1.5">
                    <span
                      className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-white"
                      style={{ backgroundColor: line.color }}
                    >
                      {line.code}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {line.direction === "I" ? "Ida" : "Vuelta"} · {line.headsign}
                    </span>
                  </span>
                  <span className="flex flex-wrap gap-1">
                    {arrivals.length > 0 ? (
                      arrivals.slice(0, SHOWN_ARRIVALS).map((arrival) => (
                        <span
                          key={arrival.plate}
                          className="rounded-md bg-foreground px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-background"
                        >
                          {arrival.plate} · {formatEta(arrival.seconds)}
                        </span>
                      ))
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        {live.status === "loading"
                          ? "Buscando micros…"
                          : live.status === "error"
                            ? "Sin posición en vivo"
                            : closed && reporting === 0
                              ? "Fuera de horario"
                              : reporting > 0
                              ? "Ninguna micro se acerca"
                              : "Sin micros reportando"}
                      </span>
                    )}
                  </span>
                </button>
                {alertsSupported() && (
                  <button
                    type="button"
                    onClick={() => void toggleWatch(line.serviceId)}
                    aria-pressed={isWatched}
                    aria-label={
                      isWatched
                        ? `Cancelar aviso de la ${line.code}`
                        : `Avisarme cuando llegue la ${line.code}`
                    }
                    className={cn(
                      "mt-1 rounded-md p-1.5 transition-colors duration-200 hover:bg-muted",
                      isWatched ? "text-foreground" : "text-muted-foreground"
                    )}
                  >
                    {isWatched ? <BellRing className="size-3.5" /> : <Bell className="size-3.5" />}
                  </button>
                )}
              </li>
            );
          })
        )}
      </ul>
      {(alertNotice || hidden > 0) && (
        <p className="border-t border-border/70 px-3 py-2 text-[11px] text-muted-foreground">
          {alertNotice ??
            `Micros en vivo de los primeros ${LIVE_LIMIT} recorridos. El resto sigue en la lista.`}
        </p>
      )}
    </section>
  );
}

function useStopBuses(lines: StopLine[], onData: (data: Record<string, LiveBus[]>) => void) {
  const [buses, setBuses] = useState<Record<string, LiveBus[]>>({});
  const [status, setStatus] = useState<LiveBusStatus>("idle");
  const key = lines.map((line) => line.serviceId).join("|");
  const linesRef = useLatest(lines);
  const onDataRef = useLatest(onData);
  const empty = lines.length === 0;

  useEffect(() => {
    const current = linesRef.current;
    if (current.length === 0) return;

    let cancelled = false;

    const load = async (initial: boolean) => {
      if (initial) setStatus("loading");
      const next: Record<string, LiveBus[]> = {};
      let failed = 0;
      let cursor = 0;

      const worker = async () => {
        while (cursor < current.length) {
          const line = current[cursor];
          cursor += 1;
          try {
            const response = await fetch(
              `/api/live?route=${encodeURIComponent(line.code)}&direction=${line.direction}`
            );
            if (!response.ok) {
              failed += 1;
              continue;
            }
            const payload = (await response.json()) as { buses?: LiveBus[] };
            next[line.serviceId] = payload.buses ?? [];
          } catch {
            failed += 1;
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(4, current.length) }, () => worker()));
      if (cancelled) return;
      setBuses(next);
      setStatus(failed === current.length ? "error" : "live");
      onDataRef.current(next);
    };

    void load(true);
    const timer = window.setInterval(() => {
      void load(false);
    }, REFRESH_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [key, linesRef, onDataRef]);

  return empty ? { buses: {}, status: "idle" as LiveBusStatus } : { buses, status };
}
