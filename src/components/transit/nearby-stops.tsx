"use client";

import { useEffect, useState } from "react";
import { Footprints, LocateFixed, X } from "lucide-react";
import { acquireFix } from "@/lib/geolocation";
import { track } from "@/lib/track";
import { nearbyStops, type MapStop, type NearbyStop } from "@/lib/map-stops";
import { walkSeconds } from "@/lib/plan-trip";
import { cn } from "@/lib/utils";
const SHOWN_LINES = 6;

type NearbyState =
  | { status: "locating" }
  | { status: "error"; message: string }
  | { status: "ready"; stops: NearbyStop[]; accuracy: number };

export function NearbyStops({
  onOpenStop,
  onClose,
}: {
  onOpenStop: (stop: MapStop) => void;
  onClose: () => void;
}) {
  const [state, setState] = useState<NearbyState>({ status: "locating" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    track("nearby_stops_opened");
  }, []);

  useEffect(() => {
    let cancelled = false;
    acquireFix({ timeoutMs: 8_000 })
      .then((fix) => {
        if (cancelled) return;
        const stops = nearbyStops(fix.lat, fix.lng);
        setState(
          stops.length > 0
            ? { status: "ready", stops, accuracy: Math.round(fix.accuracy) }
            : { status: "error", message: "No hay paraderos a menos de 600 m de tu ubicación." }
        );
      })
      .catch(() => {
        if (!cancelled) {
          setState({ status: "error", message: "No se pudo obtener tu ubicación. Revisa el permiso del navegador." });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-3 pb-1">
        <h2 className="text-[13px] font-semibold tracking-tight">Paraderos cerca de ti</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar paraderos cercanos"
          className="rounded p-0.5 text-muted-foreground/60 transition-colors hover:text-muted-foreground max-md:p-2"
        >
          <X className="size-3.5" />
        </button>
      </div>

      {state.status === "locating" && (
        <p className="px-3 py-6 text-center text-[13px] text-muted-foreground">Buscando tu ubicación…</p>
      )}

      {state.status === "error" && (
        <div className="px-3 py-6 text-center">
          <p className="text-[13px] text-muted-foreground">{state.message}</p>
          <button
            type="button"
            onClick={() => {
              setState({ status: "locating" });
              setAttempt((value) => value + 1);
            }}
            className="mt-2 inline-flex items-center gap-1 text-[12px] font-medium text-foreground underline-offset-2 hover:underline"
          >
            <LocateFixed className="size-3.5" />
            Reintentar
          </button>
        </div>
      )}

      {state.status === "ready" && (
        <>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
            {state.stops.map(({ stop, meters }) => {
              const codes = [...new Set(stop.lines.map((line) => line.code))];
              return (
                <li key={stop.id}>
                  <button
                    type="button"
                    onClick={() => onOpenStop(stop)}
                    className="w-full rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-muted/50 md:py-2"
                  >
                    <span className="block truncate text-[13px] font-medium">{stop.name}</span>
                    <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                      <Footprints className="size-3" />
                      {meters} m · {Math.max(1, Math.round(walkSeconds(meters) / 60))} min a pie
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {codes.slice(0, SHOWN_LINES).map((code) => {
                        const color = stop.lines.find((line) => line.code === code)?.color;
                        return (
                          <span
                            key={code}
                            className="rounded px-1.5 py-0.5 text-[10px] font-semibold text-white"
                            style={{ backgroundColor: color }}
                          >
                            {code}
                          </span>
                        );
                      })}
                      {codes.length > SHOWN_LINES && (
                        <span className={cn("py-0.5 text-[10px] text-muted-foreground")}>
                          +{codes.length - SHOWN_LINES}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-border/40 px-3 py-1.5 text-[10px] text-muted-foreground">
            Precisión de tu ubicación: ±{state.accuracy} m. Toca un paradero para ver las micros que se acercan.
          </p>
        </>
      )}
    </div>
  );
}
