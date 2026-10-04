"use client";

import { X } from "lucide-react";
import type { BusLine, LiveBus, LiveBusStatus } from "@/lib/types";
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

  if (!variant) return null;

  return (
    <div
      className={cn(
        "flex max-h-[42%] min-h-0 shrink-0 flex-col border-t border-border/40",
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
                      "rounded px-1.5 py-0.5 text-[11px] font-medium transition-colors",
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
                className="rounded p-0.5 text-muted-foreground/50 transition-colors hover:text-muted-foreground"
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
        <LiveBuses status={liveStatus} buses={buses} />
      </div>

      <ol className="min-h-0 flex-1 overflow-y-auto px-3 pb-2.5">
        {variant.landmarks.map((stop, index) => {
          const endpoint =
            index === 0 || index === variant.landmarks.length - 1;
          return (
            <li
              key={stop.id}
              className={cn(
                "flex gap-2 py-1 text-[12px] leading-snug",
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
}: {
  status: LiveBusStatus;
  buses: LiveBus[];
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
      <p className="text-[11px] text-muted-foreground">Ningún micro reportando.</p>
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
