"use client";

import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import {
  formatClock,
  formatWait,
  leaveMessage,
  transferLabel,
  planNotice,
  planServiceStatus,
  walkPace,
} from "@/components/transit/trip-planner";
import { operatorForLine } from "@/lib/operators";
import { orderedStopsOfService, stopsAlongVariant } from "@/lib/map-stops";
import { walkSeconds, type PlanTimes, type TripPlan } from "@/lib/plan-trip";
import { liveRideProgress, nextStopOf, progressAtStops } from "@/lib/stop-eta";
import type { BusLine, LiveBus, RouteVariant } from "@/lib/types";
import { useNow } from "@/lib/use-now";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import { cn } from "@/lib/utils";

type PeekSummaryProps =
  | { kind: "line"; line: BusLine; variant: RouteVariant; bus: LiveBus | null; onExpand: () => void }
  | { kind: "trip"; plan: TripPlan; times: PlanTimes | null; bus: LiveBus | null; onExpand: () => void };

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
      {props.kind === "line" ? <LineRecap {...props} /> : <TripRecap plan={props.plan} times={props.times} bus={props.bus} />}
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
  const profiles = useSpeedProfiles([variant.id]);
  const profile = profiles[variant.id];
  const next = useMemo(() => {
    if (!bus) return null;
    const stops = stopsAlongVariant(variant.id, variant.landmarks);
    const progress = progressAtStops(
      variant.id,
      stops.map((stop) => ({
        id: stop.id,
        lat: stop.coordinates.lat,
        lng: stop.coordinates.lng,
      })),
      bus,
      now,
      profile
    );
    const current = nextStopOf(progress ?? undefined);
    if (!current) return null;
    const stop = stops.find((item) => item.id === current.stopId);
    if (!stop) return null;
    return { name: stop.name, label: current.label };
  }, [bus, now, profile, variant]);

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
      {line.mode !== "train" && line.operator && (
        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground/60">
          {line.operator}
        </span>
      )}
    </span>
  );
}

function TripRecap({
  plan,
  times,
  bus,
}: {
  plan: TripPlan;
  times: PlanTimes | null;
  bus: LiveBus | null;
}) {
  const first = plan.legs[0];
  const last = plan.legs[plan.legs.length - 1];
  const now = useNow(bus ? 5_000 : 15_000);
  const profiles = useSpeedProfiles([first.serviceId]);
  const profile = profiles[first.serviceId];

  const ride = plan.boarded ? liveRideProgress(plan, bus, now, profile) : null;
  const next = useMemo(() => {
    if (ride) {
      return {
        boarding: false,
        name: ride.nextName,
        label: ride.nextLabel,
        remaining: ride.remaining,
        atAlight: ride.atAlight,
      };
    }
    if (!bus || first.mode === "train") return null;
    const stops = orderedStopsOfService(first.serviceId).slice(
      first.boardIndex,
      first.boardIndex + first.stopCount + 1
    );
    const progress = progressAtStops(
      first.serviceId,
      stops.map((stop) => ({ id: stop.id, lat: stop.lat, lng: stop.lng })),
      bus,
      now,
      profile
    );
    const current = nextStopOf(progress ?? undefined);
    const stop = current && stops.find((item) => item.id === current.stopId);
    if (!current || !stop) return null;
    return {
      boarding: stop.id === stops[0]?.id,
      name: stop.name,
      label: current.label,
      remaining: null as number | null,
      atAlight: false,
    };
  }, [bus, first, now, profile, ride]);

  const notice = planNotice(plan, times ?? undefined);
  const elapsed = times ? (now - times.computedAt) / 1000 : 0;
  const leave = times?.leaveInSeconds != null ? times.leaveInSeconds - elapsed : null;
  const liveNotice =
    plan.boarded
      ? notice
      : notice && leave != null && planServiceStatus(plan, times ?? undefined).state !== "closed"
        ? {
            ...notice,
            text: leaveMessage(leave, first.mode === "train" ? "tren" : "micro"),
            className:
              leave < 60 ? "text-rose-700 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400",
          }
        : notice;

  const lineNames = [
    ...new Set(plan.legs.filter((leg) => leg.mode !== "train").map((leg) => operatorForLine(leg.code))),
  ]
    .filter(Boolean)
    .join(" · ");
  const isTrain = first.mode === "train";
  const details = [
    times ? `llegas ${formatClock(times.destSeconds, times.computedAt)}` : null,
    times?.waitSeconds != null && !plan.boarded
      ? isTrain
        ? `tren sale ${formatClock(times.waitSeconds, times.computedAt)}`
        : `próxima en ${formatWait(times.waitSeconds - elapsed)}`
      : null,
    plan.legs[1]
      ? (() => {
          const change = transferLabel(times, plan.legs[1].mode === "train", now);
          return change ? `cambio ${change}` : null;
        })()
      : null,
    ride
      ? ride.atAlight
        ? "bajas en la próxima"
        : `${ride.stopCount} paradas`
      : null,
    plan.walkMeters > 0 && !plan.boarded ? `${plan.walkMeters} m a pie` : null,
  ].filter(Boolean);

  const pace = plan.boarded || next?.boarding === false ? null : walkPace(plan, leave);
  const walkMin = Math.max(1, Math.round(walkSeconds(plan.boardWalk) / 60));
  const step = next
    ? `${next.atAlight ? "Baja en" : next.boarding ? "Sube en" : "Próxima parada:"} ${next.name}${next.label ? ` · ${next.label}` : ""}`
      : pace
      ? `Camina ${walkMin} min a ${first.boardName}`
      : `${plan.boarded ? "Sigue hacia" : "Sube en"} ${first.boardName}`;

  return (
    <span className="min-w-0 flex-1">
      <span className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          {plan.legs.map((leg, index) => (
            <span key={leg.serviceId} className="flex shrink-0 items-center gap-1.5">
              {index > 0 && <ArrowRight className="size-3 text-muted-foreground" />}
              <Chip code={leg.code} color={leg.color} />
            </span>
          ))}
          <span className="truncate text-[13px] font-medium">hacia {last.headsign}</span>
        </span>
        {liveNotice && (
          <span className={cn("shrink-0 text-[12px] font-medium", liveNotice.className)}>
            {liveNotice.text.length > 28 ? "Ver detalle" : liveNotice.text}
          </span>
        )}
      </span>
      <span className="mt-1 block truncate text-[11px] text-foreground/80">
        {step}
        {pace && <span className={cn("font-medium", pace.className)}> · {pace.text}</span>}
      </span>
      {details.length > 0 && (
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
          {details.join(" · ")}
        </span>
      )}
      {lineNames && (
        <span className="mt-0.5 block truncate text-[10px] text-muted-foreground/60">
          {lineNames}
        </span>
      )}
    </span>
  );
}
