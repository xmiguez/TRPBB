"use client";

import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import type { TripPlan } from "@/lib/plan-trip";
import { nextStopOf, progressAtStops } from "@/lib/stop-eta";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";
import { useNow } from "@/lib/use-now";

type PeekSummaryProps =
  | { kind: "line"; line: BusLine; variant: RouteVariant; bus: LiveBus | null; onExpand: () => void }
  | { kind: "trip"; plan: TripPlan; onExpand: () => void };

/** One-line recap shown when the bottom sheet is lowered, so the map keeps the focus. */
export function PeekSummary(props: PeekSummaryProps) {
  const { onExpand } = props;

  return (
    <button
      type="button"
      onClick={onExpand}
      aria-label="Ampliar panel"
      className="flex min-h-0 w-full flex-1 touch-manipulation items-start px-3 pt-1 pb-2 text-left"
    >
      {props.kind === "line" ? <LineRecap {...props} /> : <TripRecap plan={props.plan} />}
    </button>
  );
}

function Chip({ code, color }: { code: string; color: string }) {
  return (
    <span
      className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-white"
      style={{ backgroundColor: color }}
    >
      {code}
    </span>
  );
}

function LineRecap({
  line,
  variant,
  bus,
}: {
  line: BusLine;
  variant: RouteVariant;
  bus: LiveBus | null;
}) {
  const now = useNow(bus ? 5_000 : 60_000);
  const next = useMemo(() => {
    if (!bus) return null;
    const progress = progressAtStops(
      variant.id,
      variant.landmarks.map((stop) => ({
        id: stop.id,
        lat: stop.coordinates.lat,
        lng: stop.coordinates.lng,
      })),
      bus,
      now
    );
    const current = nextStopOf(progress ?? undefined);
    if (!current) return null;
    const stop = variant.landmarks.find((item) => item.id === current.stopId);
    if (!stop) return null;
    return { name: stop.name, label: current.label };
  }, [bus, now, variant]);

  return (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-1.5">
        <Chip code={line.code} color={line.color} />
        <span className="truncate text-[13px] font-medium">{variant.destination}</span>
      </span>
      <span className="mt-1 block truncate text-[11px] text-muted-foreground">
        {next
          ? next.label
            ? `${next.name} · ${next.label}`
            : next.name
          : variant.id.endsWith("-R")
            ? "Vuelta"
            : "Ida"}
      </span>
    </span>
  );
}

function TripRecap({ plan }: { plan: TripPlan }) {
  const first = plan.legs[0];
  const last = plan.legs[plan.legs.length - 1];
  return (
    <span className="min-w-0 flex-1">
      <span className="flex items-center gap-1.5">
        {plan.legs.map((leg, index) => (
          <span key={leg.serviceId} className="flex items-center gap-1.5">
            {index > 0 && <ArrowRight className="size-3 text-muted-foreground" />}
            <Chip code={leg.code} color={leg.color} />
          </span>
        ))}
        <span className="truncate text-[13px] font-medium">hacia {last.headsign}</span>
      </span>
      <span className="mt-1 block truncate text-[11px] text-muted-foreground">
        Sube en {first.boardName}
        {plan.walkMeters > 0 ? ` · ${plan.walkMeters} m a pie` : ""}
      </span>
    </span>
  );
}
