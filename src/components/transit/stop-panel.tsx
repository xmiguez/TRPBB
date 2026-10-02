"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import type { MapStop, StopLine } from "@/lib/map-stops";
import type { LiveBus, LiveBusStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

const REFRESH_MS = 15_000;
const LIVE_LIMIT = 12;

type StopPanelProps = {
  stop: MapStop;
  onClose: () => void;
  onSelectLine: (lineId: string, variantId: string) => void;
};

export function StopPanel({ stop, onClose, onSelectLine }: StopPanelProps) {
  const live = useStopBuses(stop.lines.slice(0, LIVE_LIMIT));
  const hidden = Math.max(stop.lines.length - LIVE_LIMIT, 0);

  return (
    <section className="pointer-events-auto absolute top-20 right-3 z-[500] flex max-h-[min(24rem,calc(100%-6rem))] w-[min(22rem,calc(100%-1.5rem))] flex-col overflow-hidden rounded-lg border border-border/80 bg-background/95 shadow-lg backdrop-blur-sm">
      <header className="flex items-start gap-2 border-b border-border/70 px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Paradero
          </p>
          <h2 className="mt-0.5 text-sm font-semibold leading-snug">{stop.name}</h2>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            {stop.lines.length} {stop.lines.length === 1 ? "recorrido" : "recorridos"}
            {live.status === "loading" ? " · buscando micros…" : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar paradero"
          className="rounded-md p-1 text-muted-foreground transition-colors duration-200 hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </header>
      <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {stop.lines.length === 0 ? (
          <li className="px-1 py-3 text-sm text-muted-foreground">
            Este paradero no tiene recorridos cargados.
          </li>
        ) : (
          stop.lines.map((line) => {
            const plates = live.buses[line.serviceId] ?? [];
            return (
              <li key={line.serviceId}>
                <button
                  type="button"
                  onClick={() => onSelectLine(`line-${line.code}`, line.serviceId)}
                  className="flex w-full flex-col gap-1 rounded-md px-1.5 py-1.5 text-left transition-colors duration-200 hover:bg-muted"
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
                    {plates.length > 0 ? (
                      plates.map((bus) => (
                        <span
                          key={bus.plate}
                          className="rounded-md bg-foreground px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-background"
                        >
                          {bus.plate}
                        </span>
                      ))
                    ) : (
                      <span className="text-[11px] text-muted-foreground">
                        {live.status === "loading"
                          ? "Buscando micros…"
                          : live.status === "error"
                            ? "Sin posición en vivo"
                            : "Sin micros reportando"}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            );
          })
        )}
      </ul>
      {hidden > 0 && (
        <p className={cn("border-t border-border/70 px-3 py-2 text-[11px] text-muted-foreground")}>
          Micros en vivo de los primeros {LIVE_LIMIT} recorridos. El resto sigue en la lista.
        </p>
      )}
    </section>
  );
}

function useStopBuses(lines: StopLine[]) {
  const [buses, setBuses] = useState<Record<string, LiveBus[]>>({});
  const [status, setStatus] = useState<LiveBusStatus>("idle");
  const key = lines.map((line) => line.serviceId).join("|");
  const linesRef = useRef(lines);
  linesRef.current = lines;

  useEffect(() => {
    const current = linesRef.current;
    if (current.length === 0) {
      setBuses({});
      setStatus("idle");
      return;
    }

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
    };

    void load(true);
    const timer = window.setInterval(() => {
      void load(false);
    }, REFRESH_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [key]);

  return { buses, status };
}
