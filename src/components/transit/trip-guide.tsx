"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { formatClock } from "@/components/transit/trip-planner";
import type { PlanTimes, TripPlace, TripPlan } from "@/lib/plan-trip";
import type { LiveBus } from "@/lib/types";
import {
  advanceCommittedTrain,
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

export type GuidedTrip = { plan: TripPlan; destination: TripPlace; times: PlanTimes | null };

const TONE: Record<Guidance["tone"], string> = {
  info: "text-foreground",
  ok: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  alert: "text-rose-700 dark:text-rose-400",
};

function useGuide({ plan, destination, times }: GuidedTrip, vehicle: LiveBus | null) {
  const [progress, setProgress] = useState<GuideState>(() => initialGuideState(plan));
  const [fix, setFix] = useState<GuideFix | null>(null);
  const [denied, setDenied] = useState(false);
  const now = useNow(5_000);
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
    setProgress((current) => {
      const moved = advanceCommittedTrain(current, plan, times, now);
      if (moved === current) return current;
      progressRef.current = moved;
      return moved;
    });
  }, [now, plan, times]);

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

  return { progress, fix, denied, now };
}

export function TripGuide({
  guided,
  vehicle,
  compact,
  onStop,
  onExpand,
}: {
  guided: GuidedTrip;
  vehicle: LiveBus | null;
  compact: boolean;
  onStop: () => void;
  onExpand: () => void;
}) {
  const { plan, destination, times } = guided;
  const { progress, fix, denied, now } = useGuide(guided, vehicle);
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

  const detail = [guidance.detail, arrival && progress.phase !== "arrived" ? arrival : null]
    .filter(Boolean)
    .join(" · ");

  if (compact) {
    return (
      <div className="flex h-12 items-center gap-1 pr-1.5 pl-4">
        <button
          type="button"
          onClick={onExpand}
          aria-label="Ampliar indicaciones"
          className="min-w-0 flex-1 py-1 text-left"
        >
          <span className="block truncate text-[14px] font-medium leading-tight">{guidance.title}</span>
          <span
            className={cn(
              "mt-0.5 block truncate text-[11px] leading-tight",
              guidance.tone === "info" ? "text-muted-foreground" : TONE[guidance.tone]
            )}
          >
            {detail}
          </span>
        </button>
        <button
          type="button"
          onClick={onStop}
          aria-label="Terminar viaje"
          className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3">
      <div className="py-2">
        <p className="text-[15px] font-medium leading-snug">{guidance.title}</p>
        <p
          className={cn(
            "mt-1 text-[12px]",
            guidance.tone === "info" ? "text-muted-foreground" : TONE[guidance.tone]
          )}
        >
          {detail}
        </p>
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

      <button
        type="button"
        onClick={onStop}
        className="mt-auto w-full py-3 text-center text-[13px] text-muted-foreground transition-colors hover:text-foreground"
      >
        Terminar viaje
      </button>
    </div>
  );
}
