"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Flag, Navigation, X } from "lucide-react";
import { ReportForm, reportsAvailable } from "@/components/transit/report-form";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { describeStatus, serviceStatus, type ServiceStatus } from "@/lib/service-hours";
import { stopsAlongVariant } from "@/lib/map-stops";
import type { BusLine, LiveBus, LiveBusStatus } from "@/lib/types";
import { describeHeadway } from "@/lib/learned-speed";
import { marksAtStop, progressByPlate } from "@/lib/stop-eta";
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
  onPlanFrom?: (bus: LiveBus) => void;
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
  onPlanFrom,
  className,
}: RouteDetailProps) {
  const variant =
    line.variants.find((item) => item.id === selectedVariantId) ??
    line.variants[0];
  const routeStops = useMemo(
    () => (variant ? stopsAlongVariant(variant.id, variant.landmarks) : []),
    [variant]
  );

  const [reporting, setReporting] = useState(false);
  const trackedBuses = focusPlate
    ? buses.filter((bus) => bus.plate === focusPlate)
    : buses;
  const now = useNow(trackedBuses.length > 0 ? 1_000 : 60_000);
  const profiles = useSpeedProfiles(variant ? [variant.id] : []);
  const byPlate = useMemo(
    () =>
      variant
        ? progressByPlate(
            variant.id,
            routeStops.map((stop) => ({
              id: stop.id,
              lat: stop.coordinates.lat,
              lng: stop.coordinates.lng,
            })),
            trackedBuses,
            now,
            profiles[variant.id]
          )
        : {},
    [buses, focusPlate, now, profiles, routeStops, variant]
  );
  const currentStopIndex = useMemo(() => {
    const progress = focusPlate ? byPlate[focusPlate] : undefined;
    if (!progress) return -1;
    return progress.findIndex((item) => item.state === "arriving" || item.state === "next");
  }, [byPlate, focusPlate]);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list || currentStopIndex < 0) return;
    const row = list.querySelector(`[data-stop-index="${currentStopIndex}"]`);
    if (!(row instanceof HTMLElement)) return;
    const frame = requestAnimationFrame(() => {
      const listRect = list.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      const top =
        list.scrollTop +
        (rowRect.top - listRect.top) -
        (list.clientHeight - rowRect.height) / 2;
      list.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
    });
    return () => cancelAnimationFrame(frame);
  }, [currentStopIndex, focusPlate]);

  if (!variant) return null;
  const headway = describeHeadway(profiles[variant.id]);
  const status = serviceStatus(variant.schedule, new Date(now));
  const statusText = describeStatus(status);

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col border-t border-border/70 bg-muted/20",
        className
      )}
    >
      <div className="shrink-0 space-y-2 px-3 pt-3 pb-2">
        <div className="flex items-center gap-2.5">
          <span
            className="shrink-0 rounded-md px-2 py-1 text-[13px] font-bold leading-none tracking-tight text-white shadow-sm"
            style={{ backgroundColor: line.color }}
          >
            {line.code}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[13px] font-semibold leading-tight tracking-tight">
              {variant.destination}
            </h2>
            {line.mode !== "train" && line.operator && (
              <p className="mt-0.5 truncate text-[10px] leading-tight text-muted-foreground/70">
                {line.operator}
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {(variant.schedule || statusText || headway) && (
              <LineInfo
                schedule={variant.schedule}
                statusText={statusText}
                status={status}
                headway={headway}
              />
            )}
            {reportsAvailable() && !reporting && (
              <button
                type="button"
                onClick={() => setReporting(true)}
                aria-label="Reportar un problema"
                title="Reportar un problema"
                className="rounded-md p-1 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground max-md:p-2"
              >
                <Flag className="size-3.5" />
              </button>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar recorrido"
                className="rounded-md p-1 text-muted-foreground/70 transition-colors hover:bg-muted hover:text-foreground max-md:p-2"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
        </div>
        {line.variants.length > 1 && (
          <div className="flex rounded-lg bg-muted/70 p-0.5">
            {line.variants.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectVariant(item.id)}
                className={cn(
                  "flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors max-md:py-1.5 max-md:text-xs",
                  item.id === variant.id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {item.id.endsWith("-R") ? "Vuelta" : "Ida"}
              </button>
            ))}
          </div>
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
          train={line.mode === "train"}
          focusPlate={focusPlate}
          onFocusPlate={onFocusPlate}
        />
        {onPlanFrom && focusPlate && trackedBuses[0] && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onPlanFrom(trackedBuses[0]);
            }}
            className="inline-flex items-center gap-1.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground md:py-0"
          >
            <Navigation className="size-3.5" />
            Planificar a bordo
          </button>
        )}
      </div>

      <ol ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {routeStops.map((stop, index) => {
          const first = index === 0;
          const last = index === routeStops.length - 1;
          const endpoint = first || last;
          const marks = focusPlate ? marksAtStop(byPlate, index, focusPlate) : [];
          const focused = marks[0]?.mark;
          const current = focused?.state === "arriving" || focused?.state === "next";
          const passed = focused?.state === "passed";
          return (
            <li
              key={`${stop.id}-${index}`}
              data-stop={stop.id}
              data-stop-index={index}
              className={cn(
                "flex gap-2.5 text-[12px] leading-snug max-md:text-[13px]",
                passed
                  ? "text-muted-foreground/70"
                  : current || endpoint
                    ? "text-foreground"
                    : "text-muted-foreground"
              )}
            >
              <span className="relative flex w-3.5 shrink-0 justify-center">
                <span
                  className={cn(
                    "absolute left-1/2 w-px -translate-x-1/2",
                    passed ? "bg-emerald-600/50" : "bg-border",
                    first ? "top-3 bottom-0" : last ? "top-0 h-3" : "inset-y-0"
                  )}
                />
                {passed ? (
                  <Check
                    className="relative mt-1.5 size-3.5 rounded-full bg-background text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                ) : (
                  <span
                    className={cn(
                      "relative mt-[9px] rounded-full ring-2 ring-background",
                      current
                        ? "size-2.5 -translate-y-px bg-foreground"
                        : endpoint
                          ? "size-2 bg-foreground/80"
                          : "size-1.5 bg-muted-foreground/50"
                    )}
                    style={endpoint || current ? { backgroundColor: line.color } : undefined}
                  />
                )}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 py-1 max-md:py-1.5",
                  (current || endpoint) && "font-medium"
                )}
              >
                {stop.name}
                {passed && <span className="sr-only">, ya pasó</span>}
              </span>
              {focused?.label && (
                <span
                  className={cn(
                    "shrink-0 py-1 text-[11px] tabular-nums max-md:py-1.5",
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
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-border/70 text-[10px] font-semibold leading-none text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground max-md:size-6"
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
  train = false,
  focusPlate,
  onFocusPlate,
}: {
  status: LiveBusStatus;
  buses: LiveBus[];
  closed: boolean;
  train?: boolean;
  focusPlate: string | null;
  onFocusPlate?: (plate: string | null) => void;
}) {
  const vehicle = train ? "trenes" : "micros";
  if (status === "loading") {
    return <p className="text-[11px] text-muted-foreground">Buscando {vehicle}…</p>;
  }
  if (status === "error") {
    return (
      <p className="text-[11px] text-muted-foreground">Sin posición en vivo.</p>
    );
  }
  if (status === "live" && buses.length === 0) {
    return (
      <p className="text-[11px] text-muted-foreground">
        {closed
          ? `Sin ${vehicle}: la línea no está en horario.`
          : train
            ? "Ningún tren en servicio."
            : "Ningún micro reportando."}
      </p>
    );
  }
  if (status !== "live") return null;

  return (
    <ul className="flex flex-wrap gap-1">
      {buses.map((bus) => {
        const following = focusPlate === bus.plate;
        const classes = cn(
          "rounded-md border px-1.5 py-0.5 text-[11px] font-medium tabular-nums",
          following
            ? "border-foreground bg-foreground text-background"
            : "border-border/60 bg-muted/60",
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
