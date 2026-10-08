"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Navigation, Square } from "lucide-react";
import { formatClock } from "@/components/transit/trip-planner";
import type { PlanTimes, TripPlace, TripPlan } from "@/lib/plan-trip";
import type { LiveBus } from "@/lib/types";
import {
  advanceGuide,
  describeGuide,
  guideSteps,
  initialGuideState,
  ridingProgress,
  type GuideFix,
  type GuideState,
  type Guidance,
} from "@/lib/trip-guidance";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

export type GuidedTrip = { plan: TripPlan; destination: TripPlace };

const TONE: Record<Guidance["tone"], string> = {
  info: "text-foreground",
  ok: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  alert: "text-rose-700 dark:text-rose-400",
};

function useGuide({ plan, destination }: GuidedTrip, vehicle: LiveBus | null) {
  const [progress, setProgress] = useState<GuideState>(() => initialGuideState(plan));
  const [fix, setFix] = useState<GuideFix | null>(null);
  const [denied, setDenied] = useState(false);
  const progressRef = useRef(progress);
  progressRef.current = progress;

  useEffect(() => {
    if (!navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (position) => {
        const next = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        };
        setFix(next);
        const moved = advanceGuide(progressRef.current, plan, destination, next);
        if (moved !== progressRef.current) {
          progressRef.current = moved;
          setProgress(moved);
        }
      },
      (error) => {
        if (error.code === error.PERMISSION_DENIED) setDenied(true);
      },
      { enableHighAccuracy: true, maximumAge: 2_000, timeout: 20_000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [destination, plan]);

  useEffect(() => {
    if (!vehicle) return;
    const fromVehicle: GuideFix = { lat: vehicle.lat, lng: vehicle.lng, accuracy: 20 };
    setProgress((current) => {
      const riding = current.phase === "riding";
      const boardedRide = Boolean(plan.boarded) && current.phase !== "toDest" && current.phase !== "arrived";
      if (!riding && !boardedRide) return current;
      const moved = advanceGuide(current, plan, destination, fromVehicle);
      progressRef.current = moved;
      return moved;
    });
  }, [destination, plan, vehicle]);

  return { progress, fix, denied };
}

export function TripGuide({
  guided,
  times,
  vehicle,
  compact,
  onStop,
  onExpand,
}: {
  guided: GuidedTrip;
  times: PlanTimes | null;
  vehicle: LiveBus | null;
  compact: boolean;
  onStop: () => void;
  onExpand: () => void;
}) {
  const { plan, destination } = guided;
  const { progress, fix, denied } = useGuide(guided, vehicle);
  const now = useNow(5_000);
  const guidance = useMemo(
    () =>
      denied && !vehicle
        ? ({
            title: "Sin acceso a tu ubicación",
            detail: "Permite el GPS en el navegador para seguir el viaje",
            tone: "warn",
          } satisfies Guidance)
        : describeGuide(progress, plan, destination, fix, times, now, vehicle),
    [denied, destination, fix, now, plan, progress, times, vehicle]
  );
  const stops = useMemo(
    () => ridingProgress(progress, plan, fix, vehicle, now),
    [fix, now, plan, progress, vehicle]
  );
  const steps = useMemo(
    () => guideSteps(progress, plan, destination, stops),
    [destination, plan, progress, stops]
  );
  const arrival = times ? formatClock(times.destSeconds, times.computedAt) : null;

  if (compact) {
    return (
      <button
        type="button"
        onClick={onExpand}
        aria-label="Ampliar panel"
        className="flex min-h-0 w-full flex-1 touch-manipulation items-start gap-2 px-3 pt-1 pb-2 text-left"
      >
        <Navigation className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate text-[13px] font-medium", TONE[guidance.tone])}>
            {guidance.title}
          </span>
          <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
            {guidance.detail}
          </span>
          {arrival && progress.phase !== "arrived" && (
            <span className="mt-0.5 block truncate text-[10px] text-muted-foreground/70">
              Llegas {arrival}
            </span>
          )}
        </span>
      </button>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3">
      <div className="flex items-center justify-between gap-2 py-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          <Navigation className="size-3.5" />
          Viaje en curso
        </span>
        <button
          type="button"
          onClick={onStop}
          className="inline-flex items-center gap-1 rounded-md border border-border/60 px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground"
        >
          <Square className="size-3" />
          Terminar
        </button>
      </div>

      <div className="rounded-xl bg-muted/50 px-3 py-3">
        <p className={cn("text-[15px] font-semibold leading-snug", TONE[guidance.tone])}>
          {guidance.title}
        </p>
        <p className="mt-1 text-[12px] text-muted-foreground">{guidance.detail}</p>
        {arrival && progress.phase !== "arrived" && (
          <p className="mt-1.5 text-[11px] text-muted-foreground/80">Llegas a las {arrival}</p>
        )}
      </div>

      <ol className="mt-3 space-y-1.5">
        {steps.map((step) => (
          <li key={step.key} className="flex items-start gap-2 text-[12px] leading-snug">
            <span
              className={cn(
                "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                step.status === "done" && "border-emerald-600 bg-emerald-600 text-white",
                step.status === "current" && "border-foreground",
                step.status === "pending" && "border-border"
              )}
            >
              {step.status === "done" ? (
                <Check className="size-3" />
              ) : step.status === "current" ? (
                <span className="size-1.5 rounded-full bg-foreground" />
              ) : null}
            </span>
            <span
              className={cn(
                step.status === "done" && "text-muted-foreground line-through",
                step.status === "pending" && "text-muted-foreground",
                step.status === "current" && "font-medium"
              )}
            >
              {step.label}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
