"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Flag, X } from "lucide-react";
import { ReportForm, reportsAvailable } from "@/components/transit/report-form";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { describeStatus, serviceStatus, type ServiceStatus } from "@/lib/service-hours";
import type { BusLine, LiveBus, LiveBusStatus } from "@/lib/types";
import { describeHeadway } from "@/lib/learned-speed";
import { marksAtStop, nextStopOf, progressByPlate } from "@/lib/stop-eta";
import { useNow } from "@/lib/use-now";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import { cn } from "@/lib/utils";

type RouteDetailProps = {
  line: BusLine;
  selectedVariantId: string;
  onSelectVariant: (variantId: string) => void;
  onClose?: () => void;
  buses: LiveBus[];
  liveStatus: LiveBusStatus;
  focusPlate?: string | null;
  onFocusPlate?: (plate: string | null) => void;
  className?: string;
};

export function RouteDetail({
  line,
  selectedVariantId,
  onSelectVariant,
  onClose,
  buses,
  liveStatus,
  focusPlate = null,
  onFocusPlate,
  className,
}: RouteDetailProps) {
  const variant =
    line.variants.find((item) => item.id === selectedVariantId) ??
    line.variants[0];

  const [reporting, setReporting] = useState(false);
  const trackedBuses = focusPlate
    ? buses.filter((bus) => bus.plate === focusPlate)
    : buses;
  const now = useNow(trackedBuses.length > 0 ? 5_000 : 60_000);
  const profiles = useSpeedProfiles(variant ? [variant.id] : []);
  const byPlate = useMemo(
    () =>
      variant
        ? progressByPlate(
            variant.id,
            variant.landmarks.map((stop) => ({
              id: stop.id,
              lat: stop.coordinates.lat,
              lng: stop.coordinates.lng,
            })),
            trackedBuses,
            now,
            profiles[variant.id]
          )
        : {},
    [buses, focusPlate, now, profiles, variant]
  );
  const currentStopId = nextStopOf(focusPlate ? byPlate[focusPlate] : undefined)?.stopId;
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list || !currentStopId) return;
    const row = list.querySelector(`[data-stop="${CSS.escape(currentStopId)}"]`);
    if (!(row instanceof HTMLElement)) return;
    list.scrollTo({ top: Math.max(0, row.offsetTop - list.clientHeight / 3), behavior: "smooth" });
  }, [currentStopId, focusPlate]);

  if (!variant) return null;
  const headway = describeHeadway(profiles[variant.id]);
  const status = serviceStatus(variant.schedule, new Date(now));
  const statusText = describeStatus(status);

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col border-t border-border/40",
        className
      )}
    >
      <div className="shrink-0 space-y-1.5 px-3 pt-2.5 pb-1.5">
        <div className="flex items-start justify-between gap-2">
          <h2 className="flex min-w-0 items-center gap-1 text-[13px] font-semibold tracking-tight">
            <span className="min-w-0 truncate">
              {line.code}
              <span className="font-normal text-muted-foreground">
                {" "}
                · {variant.destination}
              </span>
            </span>
            {(variant.schedule || statusText || headway) && (
              <LineInfo
                schedule={variant.schedule}
                statusText={statusText}
                status={status}
                headway={headway}
              />
            )}
          </h2>
          <div className="flex shrink-0 items-center gap-0.5">
            {line.variants.length > 1 && (
              <div className="flex gap-0.5">
                {line.variants.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectVariant(item.id)}
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors max-md:px-3 max-md:py-1.5 max-md:text-xs",
                      item.id === variant.id
                        ? "bg-foreground text-background"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {item.id.endsWith("-R") ? "Vuelta" : "Ida"}
                  </button>
                ))}
              </div>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar recorrido"
                className="rounded p-0.5 text-muted-foreground/60 transition-colors hover:text-muted-foreground max-md:p-2"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>
        {reportsAvailable() && !reporting && (
          <button
            type="button"
            onClick={() => setReporting(true)}
            className="inline-flex items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground max-md:-my-1 max-md:py-2"
          >
            <Flag className="size-3" />
            Reportar un problema
          </button>
        )}
        {reporting && (
          <ReportForm
            kinds={["bus_missing", "schedule_wrong", "other"]}
            context={{ serviceId: variant.id, subject: `Línea ${variant.code}` }}
            onClose={() => setReporting(false)}
            className="py-1"
          />
        )}
        <LiveBuses
          status={liveStatus}
          buses={focusPlate ? trackedBuses : buses}
          closed={status.state === "closed"}
          focusPlate={focusPlate}
          onFocusPlate={onFocusPlate}
        />
      </div>

      <ol ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3 pb-2.5">
        {variant.landmarks.map((stop, index) => {
          const endpoint =
            index === 0 || index === variant.landmarks.length - 1;
          const marks = focusPlate ? marksAtStop(byPlate, index, focusPlate) : [];
          const focused = marks[0]?.mark;
          const current = focused?.state === "arriving" || focused?.state === "next";
          return (
            <li
              key={`${stop.id}-${index}`}
              data-stop={stop.id}
              className={cn(
                "flex gap-2 py-1 text-[12px] leading-snug max-md:py-1.5 max-md:text-[13px]",
                focused?.state === "passed"
                  ? "text-muted-foreground/70"
                  : current || endpoint
                    ? "text-foreground"
                    : "text-muted-foreground"
              )}
            >
              {focused?.state === "passed" ? (
                <Check
                  className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
                  aria-hidden="true"
                />
              ) : (
                <span
                  className={cn(
                    "mt-[7px] size-1 shrink-0 rounded-full bg-current",
                    current ? "opacity-100" : "opacity-50"
                  )}
                />
              )}
              <span className="min-w-0 flex-1">
                {stop.name}
                {focused?.state === "passed" && <span className="sr-only">, ya pasó</span>}
              </span>
              {focused?.label && (
                <span
                  className={cn(
                    "shrink-0 text-[11px] tabular-nums",
                    focused.state === "arriving"
                      ? "font-medium text-emerald-700 dark:text-emerald-400"
                      : focused.state === "next"
                        ? "font-medium text-foreground"
                        : "text-muted-foreground/80"
                  )}
                >
                  {focused.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function LineInfo({
  schedule,
  statusText,
  status,
  headway,
}: {
  schedule: string;
  statusText: string | null;
  status: ServiceStatus;
  headway: string | null;
}) {
  const alert =
    status.state === "closed" || (status.state === "open" && status.closingSoon);
  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label="Horario y estado de la línea"
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border/70 text-[10px] font-semibold leading-none text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
      >
        i
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        className="w-[min(16rem,calc(100vw-2rem))] gap-1.5 p-2.5 text-[12px] leading-snug"
      >
        {schedule && <p className="text-muted-foreground">{schedule}</p>}
        {statusText && (
          <p
            className={cn(
              "font-medium",
              alert ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"
            )}
          >
            {statusText}
          </p>
        )}
        {headway && <p className="text-muted-foreground">{headway}</p>}
      </PopoverContent>
    </Popover>
  );
}

function LiveBuses({
  status,
  buses,
  closed,
  focusPlate,
  onFocusPlate,
}: {
  status: LiveBusStatus;
  buses: LiveBus[];
  closed: boolean;
  focusPlate: string | null;
  onFocusPlate?: (plate: string | null) => void;
}) {
  if (status === "loading") {
    return <p className="text-[11px] text-muted-foreground">Buscando micros…</p>;
  }
  if (status === "error") {
    return (
      <p className="text-[11px] text-muted-foreground">Sin posición en vivo.</p>
    );
  }
  if (status === "live" && buses.length === 0) {
    return (
      <p className="text-[11px] text-muted-foreground">
        {closed ? "Sin micros: la línea no está en horario." : "Ningún micro reportando."}
      </p>
    );
  }
  if (status !== "live") return null;

  return (
    <ul className="flex flex-wrap gap-1">
      {buses.map((bus) => {
        const following = focusPlate === bus.plate;
        const classes = cn(
          "rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
          following ? "bg-foreground text-background" : "bg-muted",
          onFocusPlate && "transition-colors hover:bg-foreground/90 hover:text-background"
        );
        if (!onFocusPlate) {
          return (
            <li key={bus.plate}>
              <span className={classes}>{bus.plate}</span>
            </li>
          );
        }
        return (
          <li key={bus.plate}>
            <button
              type="button"
              aria-pressed={following}
              aria-label={following ? `Dejar de seguir ${bus.plate}` : `Seguir ${bus.plate}`}
              onClick={() => onFocusPlate(following ? null : bus.plate)}
              className={classes}
            >
              {bus.plate}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
