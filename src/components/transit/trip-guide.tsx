"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { formatClock } from "@/components/transit/trip-planner";
import { operatorForLine } from "@/lib/operators";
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
import { geoWatchOptions } from "@/lib/geolocation";
import { useNow } from "@/lib/use-now";
import { cn } from "@/lib/utils";

export type GuidedTrip = { plan: TripPlan; destination: TripPlace; times: PlanTimes | null };

function lineCompany(plan: TripPlan, progress: GuideState) {
  if (progress.phase === "arrived" || progress.phase === "toDest") return null;
  const leg = plan.legs[progress.legIndex];
  if (!leg) return null;
  return leg.mode === "train" ? "Biotren" : operatorForLine(leg.code);
}

const TONE: Record<Guidance["tone"], string> = {
  info: "text-foreground",
  ok: "text-emerald-700 dark:text-emerald-400",
  warn: "text-amber-700 dark:text-amber-400",
  alert: "text-rose-700 dark:text-rose-400",
};

function useGuide(
  { plan, destination, times }: GuidedTrip,
  vehicle: LiveBus | null,
  userFix: GuideFix | null
) {
  const [progress, setProgress] = useState<GuideState>(() => initialGuideState(plan));
  const [fix, setFix] = useState<GuideFix | null>(userFix);
  const now = useNow(5_000);
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const locateOnUser = userFix != null;

  useEffect(() => {
    if (!navigator.geolocation) return;
    let watchId = 0;
    let cancelled = false;

    const start = () => {
      if (cancelled || watchId) return;
      watchId = navigator.geolocation.watchPosition(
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
        () => undefined,
        geoWatchOptions({
          enableHighAccuracy: !/Macintosh/.test(navigator.userAgent),
          maximumAge: 15_000,
        })
      );
    };

    // Reviewing a plan must not prompt for GPS. Follow live only if already allowed.
    const permissions = navigator.permissions;
    if (permissions && "query" in permissions) {
      void permissions
        .query({ name: "geolocation" })
        .then((status) => {
          if (status.state === "granted") start();
          status.onchange = () => {
            if (status.state === "granted") start();
          };
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
      if (watchId) navigator.geolocation.clearWatch(watchId);
    };
  }, [destination, plan]);

  useEffect(() => {
    if (!userFix) return;
    setFix(userFix);
    const moved = advanceGuide(progressRef.current, plan, destination, userFix);
    if (moved === progressRef.current) return;
    progressRef.current = moved;
    setProgress(moved);
  }, [destination, plan, userFix]);

  useEffect(() => {
    setProgress((current) => {
      const moved = advanceCommittedTrain(current, plan, times, now);
      if (moved === current) return current;
      progressRef.current = moved;
      return moved;
    });
  }, [now, plan, times]);

  useEffect(() => {
    if (locateOnUser || !vehicle) return;
    const fromVehicle: GuideFix = { lat: vehicle.lat, lng: vehicle.lng, accuracy: 20 };
    setProgress((current) => {
      const riding = current.phase === "riding";
      const boardedRide = Boolean(plan.boarded) && current.phase !== "toDest" && current.phase !== "arrived";
      if (!riding && !boardedRide) return current;
      const moved = advanceGuide(current, plan, destination, fromVehicle);
      progressRef.current = moved;
      return moved;
    });
  }, [destination, locateOnUser, plan, vehicle]);

  return { progress, fix, now, locateOnUser };
}

export function TripGuide({
  guided,
  vehicle,
  userFix = null,
  compact,
  onStop,
  onExpand,
}: {
  guided: GuidedTrip;
  vehicle: LiveBus | null;
  /** Phone fix from the map button. While set, the ride follows this point instead of the vehicle. */
  userFix?: GuideFix | null;
  compact: boolean;
  onStop: () => void;
  onExpand: () => void;
}) {
  const { plan, destination, times } = guided;
  const { progress, fix, now, locateOnUser } = useGuide(guided, vehicle, userFix);
  const here = userFix ?? fix;
  const guidance = useMemo(
    () => describeGuide(progress, plan, destination, here, times, now, vehicle, locateOnUser),
    [destination, here, locateOnUser, now, plan, progress, times, vehicle]
  );
  const stops = useMemo(
    () => ridingProgress(progress, plan, here, vehicle, now, locateOnUser),
    [here, locateOnUser, now, plan, progress, vehicle]
  );
  const steps = useMemo(
    () => guideSteps(progress, plan, destination, stops),
    [destination, plan, progress, stops]
  );
  const arrival = times ? formatClock(times.destSeconds, times.computedAt) : null;

  const detail = [guidance.detail, arrival && progress.phase !== "arrived" ? arrival : null]
    .filter(Boolean)
    .join(" · ");
  const company = lineCompany(plan, progress);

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
          <span className="mt-0.5 flex items-baseline gap-2">
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[11px] leading-tight",
                guidance.tone === "info" ? "text-muted-foreground" : TONE[guidance.tone]
              )}
            >
              {detail}
            </span>
            {company && (
              <span className="max-w-[42%] shrink-0 truncate text-[10px] leading-tight text-muted-foreground/70">
                {company}
              </span>
            )}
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
        <p className="mt-1 flex items-baseline gap-2 text-[12px]">
          <span className={cn("min-w-0", guidance.tone === "info" ? "text-muted-foreground" : TONE[guidance.tone])}>
            {detail}
          </span>
          {company && (
            <span className="shrink-0 text-[11px] text-muted-foreground/70">{company}</span>
          )}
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
