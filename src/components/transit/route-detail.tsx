"use client";

import { Bus, Clock3, MapPinned, Route } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { BusLine, LiveBus, LiveBusStatus } from "@/lib/types";
import { cn } from "@/lib/utils";

type RouteDetailProps = {
  line: BusLine;
  selectedVariantId: string;
  onSelectVariant: (variantId: string) => void;
  buses: LiveBus[];
  liveStatus: LiveBusStatus;
  liveUpdatedAt: string | null;
};

export function RouteDetail({
  line,
  selectedVariantId,
  onSelectVariant,
  buses,
  liveStatus,
  liveUpdatedAt,
}: RouteDetailProps) {
  const variant =
    line.variants.find((item) => item.id === selectedVariantId) ??
    line.variants[0];

  if (!variant) return null;

  const scheduleParts = variant.schedule.split(" · ").filter(Boolean);

  return (
    <div className="flex h-full min-h-0 flex-col border-t border-border/70 bg-background">
      <div className="shrink-0 space-y-2.5 px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold tracking-tight">
              {line.code} · {variant.destination}
            </h2>
            <p className="mt-0.5 truncate text-sm text-muted-foreground">
              {variant.name}
            </p>
          </div>
          <Badge
            variant="outline"
            className="shrink-0 rounded-md border-border/80 px-2 py-0.5 text-[11px] font-medium shadow-none"
          >
            {line.operator}
          </Badge>
        </div>

        {line.variants.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {line.variants.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectVariant(item.id)}
                className={cn(
                  "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors duration-200",
                  item.id === variant.id
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border/80 bg-background text-muted-foreground hover:border-border hover:text-foreground"
                )}
              >
                {item.code}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-1 text-sm leading-snug">
          <p className="flex min-w-0 items-center gap-2">
            <MapPinned className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">
              <span className="text-muted-foreground">Origen · </span>
              {variant.origin}
            </span>
          </p>
          <p className="flex min-w-0 items-center gap-2">
            <Route className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">
              <span className="text-muted-foreground">Destino · </span>
              {variant.destination}
            </span>
          </p>
          <div className="flex items-start gap-2 text-muted-foreground">
            <Clock3 className="mt-0.5 size-3.5 shrink-0" />
            <ul>
              {scheduleParts.map((part) => (
                <li key={part}>{part}</li>
              ))}
            </ul>
          </div>
        </div>
        <LiveBuses status={liveStatus} buses={buses} updatedAt={liveUpdatedAt} />
      </div>

      <div className="flex min-h-0 flex-1 flex-col border-t border-border/70">
        <p className="shrink-0 px-4 pt-3 pb-1 text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
          Hitos principales
        </p>
        <ol className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
          {variant.landmarks.map((stop, index) => {
            const endpoint =
              index === 0 || index === variant.landmarks.length - 1;

            return (
              <li
                key={stop.id}
                className="flex items-start gap-3 border-b border-border/50 py-2.5 last:border-b-0"
              >
                <span
                  className={cn(
                    "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums",
                    endpoint
                      ? "bg-foreground text-background"
                      : "bg-muted text-muted-foreground"
                  )}
                >
                  {index + 1}
                </span>
                <span className="min-w-0 text-sm leading-snug text-foreground">
                  {stop.name}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

function LiveBuses({
  status,
  buses,
  updatedAt,
}: {
  status: LiveBusStatus;
  buses: LiveBus[];
  updatedAt: string | null;
}) {
  const updatedLabel = updatedAt
    ? new Date(updatedAt).toLocaleTimeString("es-CL", {
        hour: "2-digit",
        minute: "2-digit",
      })
    : null;

  return (
    <div className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2">
      <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
        <Bus className="size-3.5" />
        En circulación
        {updatedLabel && status === "live" && (
          <span className="ml-auto normal-case tracking-normal">{updatedLabel}</span>
        )}
      </p>
      {status === "loading" && (
        <p className="mt-1 text-sm text-muted-foreground">Buscando micros…</p>
      )}
      {status === "error" && (
        <p className="mt-1 text-sm text-muted-foreground">
          No se pudo leer la posición en vivo.
        </p>
      )}
      {status === "live" && buses.length === 0 && (
        <p className="mt-1 text-sm text-muted-foreground">
          Ningún micro está reportando este recorrido.
        </p>
      )}
      {status === "live" && buses.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {buses.map((bus) => (
            <li
              key={bus.plate}
              className="rounded-md bg-foreground px-1.5 py-0.5 text-[11px] font-semibold tracking-wide text-background"
            >
              {bus.plate}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
