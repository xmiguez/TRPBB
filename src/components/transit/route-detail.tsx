"use client";

import { useState } from "react";
import { Flag, X } from "lucide-react";
import { ReportForm, reportsAvailable } from "@/components/transit/report-form";
import { describeStatus, serviceStatus } from "@/lib/service-hours";
import type { BusLine, LiveBus, LiveBusStatus } from "@/lib/types";
import { describeHeadway } from "@/lib/learned-speed";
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
  className?: string;
};

export function RouteDetail({
  line,
  selectedVariantId,
  onSelectVariant,
  onClose,
  buses,
  liveStatus,
  className,
}: RouteDetailProps) {
  const variant =
    line.variants.find((item) => item.id === selectedVariantId) ??
    line.variants[0];

  const [reporting, setReporting] = useState(false);
  const now = useNow(60_000);
  const profiles = useSpeedProfiles(variant ? [variant.id] : []);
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
          <h2 className="min-w-0 truncate text-[13px] font-semibold tracking-tight">
            {line.code}
            <span className="font-normal text-muted-foreground">
              {" "}
              · {variant.destination}
            </span>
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
        {variant.schedule && (
          <p className="truncate text-[11px] text-muted-foreground">
            {variant.schedule}
          </p>
        )}
        {statusText && (
          <p
            className={cn(
              "text-[11px] font-medium",
              status.state === "closed" || (status.state === "open" && status.closingSoon)
                ? "text-amber-700 dark:text-amber-400"
                : "text-emerald-700 dark:text-emerald-400"
            )}
          >
            {statusText}
          </p>
        )}
        {headway && <p className="text-[11px] text-muted-foreground">{headway}</p>}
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
          buses={buses}
          closed={status.state === "closed"}
        />
      </div>

      <ol className="min-h-0 flex-1 overflow-y-auto px-3 pb-2.5">
        {variant.landmarks.map((stop, index) => {
          const endpoint =
            index === 0 || index === variant.landmarks.length - 1;
          return (
            <li
              key={stop.id}
              className={cn(
                "flex gap-2 py-1 text-[12px] leading-snug max-md:py-1.5 max-md:text-[13px]",
                endpoint ? "text-foreground" : "text-muted-foreground"
              )}
            >
              <span className="mt-[7px] size-1 shrink-0 rounded-full bg-current opacity-50" />
              <span className="min-w-0">{stop.name}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function LiveBuses({
  status,
  buses,
  closed,
}: {
  status: LiveBusStatus;
  buses: LiveBus[];
  closed: boolean;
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
      {buses.map((bus) => (
        <li
          key={bus.plate}
          className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums"
        >
          {bus.plate}
        </li>
      ))}
    </ul>
  );
}
