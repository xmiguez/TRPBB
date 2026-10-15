"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ChevronLeft, List, MapPin, PanelLeftClose } from "lucide-react";
import { Button } from "@/components/ui/button";
import { NearbyStops } from "@/components/transit/nearby-stops";
import { PeekSummary } from "@/components/transit/peek-summary";
import { RouteDetail } from "@/components/transit/route-detail";
import { RouteList } from "@/components/transit/route-list";
import { RouteMap } from "@/components/transit/route-map";
import { RouteSearch } from "@/components/transit/route-search";
import { TripGuide, type GuidedTrip } from "@/components/transit/trip-guide";
import { DestinationAsk, formatWait, TripPlanner } from "@/components/transit/trip-planner";
import { isGpsPlace, placeFromGps, placeFromVehicle } from "@/components/transit/map/helpers";
import type { UserLocation } from "@/components/transit/map/types";
import { acquireFix, mergeFix, type Fix } from "@/lib/geolocation";
import { findStop, type MapStop } from "@/lib/map-stops";
import { metersUntilBoard, type PlanTimes, type TripPlace, type TripPlan } from "@/lib/plan-trip";
import type { LiveBus } from "@/lib/types";
import { metersBetween, slicePathBetween } from "@/lib/predict-bus";
import { BUS_LINES, hasLiveFeed, searchLines } from "@/lib/routes";
import { pathIndexForService } from "@/lib/service-paths";
import { liveRideProgress } from "@/lib/stop-eta";
import { travellerProbe } from "@/lib/trip-guidance";
import { looksLikePlate, matchLivePlates } from "@/lib/search-plates";
import { readTripFromSearch, tripUrl } from "@/lib/trip-url";
import { useAllLiveBuses, useLiveBuses } from "@/lib/use-live-buses";
import { useSpeedProfiles } from "@/lib/use-speed-profiles";
import { useScheduledTrains } from "@/lib/use-scheduled-trains";
import { useReverseLabel } from "@/lib/use-reverse-label";
import { useMediaQuery } from "@/lib/use-media-query";
import { useWalkRoutes, type WalkSegment } from "@/lib/use-walk-routes";
import { cn } from "@/lib/utils";
import { MAX_WALK_METERS, MIN_WALK_METERS, midpointOf } from "@/lib/walk-route";

const WALK_COLOR = "#475569";
// Heights of the phone bottom sheet; the Tailwind classes on the aside must match.
const SHEET_OPEN_HEIGHT = "min(50dvh, 32rem)";
const SHEET_PLAN_HEIGHT = "calc(min(58dvh, 34rem) + env(safe-area-inset-bottom))";
const SHEET_GUIDE_HEIGHT = "calc(6.25rem + env(safe-area-inset-bottom))";
const SHEET_ASK_HEIGHT = "calc(4.75rem + env(safe-area-inset-bottom))";
const SIDE_PANEL_WIDTH = "20.75rem";
const SWIPE_PX = 24;

export function TransitShell() {
  const lines = BUS_LINES;
  const [query, setQuery] = useState("");
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | null>(
    null
  );
  const isMobile = useMediaQuery("(max-width: 767px)");
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  const panelOpen = panelChoice ?? false;
  const setPanelOpen = useCallback(
    (value: boolean | ((open: boolean) => boolean)) =>
      setPanelChoice((choice) =>
        typeof value === "function" ? value(choice ?? false) : value
      ),
    []
  );
  const [mode, setMode] = useState<"lines" | "plan">("lines");
  const [trip, setTrip] = useState<TripPlan | null>(null);
  const [origin, setOrigin] = useState<TripPlace | null>(null);
  const [destination, setDestination] = useState<TripPlace | null>(null);
  const [pickTarget, setPickTarget] = useState<"origin" | "destination" | null>(null);
  const [pickGuard, setPickGuard] = useState(0);
  useReverseLabel(origin, setOrigin);
  useReverseLabel(destination, setDestination);
  const [, startTransition] = useTransition();
  const [cameraNonce, setCameraNonce] = useState(0);
  const [busFocusToken, setBusFocusToken] = useState(0);
  const [focusedPlate, setFocusedPlate] = useState<string | null>(null);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [tripTimes, setTripTimes] = useState<PlanTimes | null>(null);
  const [guided, setGuided] = useState<GuidedTrip | null>(null);
  const [stopRequest, setStopRequest] = useState<{ stop: MapStop; nonce: number } | null>(null);
  const { inset: keyboardInset, mapRef } = useMobileViewport();
  const urlSynced = useRef(false);

  // A shared link carries the trip in the query string; read it once after mount
  // so the server-rendered markup stays identical to the first client render.
  useEffect(() => {
    const shared = readTripFromSearch(window.location.search);
    if (!shared) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setMode("plan");
    setOrigin(shared.origin);
    setDestination(shared.destination);
    setPanelChoice(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  // `?stop=<id>` opens that paradero and then drops the query.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const stop = findStop(params.get("stop") ?? "");
    if (!stop) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    setStopRequest({ stop, nonce: 1 });
    setPanelChoice(false);
    /* eslint-enable react-hooks/set-state-in-effect */
    params.delete("stop");
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`);
  }, []);

  useEffect(() => {
    // The first pass runs before the shared trip has been applied; skip it so the
    // incoming query string is not wiped.
    if (!urlSynced.current) {
      urlSynced.current = true;
      return;
    }
    const next = mode === "plan" ? tripUrl(window.location, origin, destination) : tripUrl(window.location, null, null);
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next !== current) window.history.replaceState(null, "", next);
  }, [destination, mode, origin]);

  const guidedRef = useRef(guided);
  guidedRef.current = guided;
  const originRef = useRef(origin);
  originRef.current = origin;
  const lastFixRef = useRef<Fix | null>(null);
  const [userFix, setUserFix] = useState<UserLocation | null>(null);
  const gpsOriginSeq = useRef(0);
  const [locatingOrigin, setLocatingOrigin] = useState(false);

  const handleTripSelect = useCallback((plan: TripPlan | null, focusMap?: boolean) => {
    if (guidedRef.current) return;
    setTrip(plan);
    if (focusMap) setCameraNonce((nonce) => nonce + 1);
  }, []);

  const filteredLines = useMemo(
    () => searchLines(query, lines),
    [lines, query]
  );
  const searchingPlates = looksLikePlate(query);
  const fleet = useAllLiveBuses(searchingPlates);
  const plateHits = useMemo(
    () => (searchingPlates ? matchLivePlates(query, fleet.buses, lines) : []),
    [fleet.buses, lines, query, searchingPlates]
  );

  const selectedLine =
    lines.find((line) => line.id === selectedLineId) ?? null;
  const searching = query.trim().length > 0;
  const mobileDetail = Boolean(selectedLine);
  const sheetOpen = panelOpen || searching;

  const resolvedVariantId =
    selectedLine &&
    selectedVariantId &&
    selectedLine.variants.some((variant) => variant.id === selectedVariantId)
      ? selectedVariantId
      : (selectedLine?.variants[0]?.id ?? null);

  const selectedVariant =
    selectedLine?.variants.find((variant) => variant.id === resolvedVariantId) ??
    null;

  const activeTrip = guided?.plan ?? trip;
  const activeDestination = guided?.destination ?? destination;
  const tripLive = guided || mode === "plan" ? activeTrip?.legs[0] : null;
  const mapLine =
    tripLive
      ? (lines.find((line) => line.id === tripLive.lineId) ?? selectedLine)
      : selectedLine;
  const mapVariant = tripLive
    ? (mapLine?.variants.find((variant) => variant.id === tripLive.serviceId) ??
      null)
    : selectedVariant;
  const liveDirection = tripLive
    ? tripLive.serviceId.endsWith("-R")
      ? "R"
      : "I"
    : selectedVariant
      ? selectedVariant.id.endsWith("-R")
        ? "R"
        : "I"
      : null;
  const liveRoute = tripLive
    ? tripLive.mode === "train"
      ? null
      : tripLive.code
    : (hasLiveFeed(selectedLine) ? selectedLine?.code : null) ?? null;
  const transferLeg =
    (guided || mode === "plan") && activeTrip && activeTrip.legs.length > 1
      ? activeTrip.legs[1]
      : null;
  const transferIsTrain = transferLeg?.mode === "train";
  const transferLine = transferLeg
    ? (lines.find((line) => line.id === transferLeg.lineId) ?? null)
    : null;
  const transferDirection = transferLeg?.serviceId.endsWith("-R") ? "R" : "I";
  const live = useLiveBuses(liveRoute, liveRoute ? liveDirection ?? "I" : null);
  const transferLive = useLiveBuses(
    transferLeg && !transferIsTrain ? transferLeg.code : null,
    transferLeg && !transferIsTrain ? transferDirection : null
  );
  const trains = useScheduledTrains(mapLine?.mode === "train" ? mapLine : null);
  const transferTrains = useScheduledTrains(
    transferIsTrain && transferLine?.mode === "train" ? transferLine : null
  );
  const liveBuses =
    trains.length > 0
      ? trains.filter((train) => !liveDirection || train.direction === liveDirection)
      : live.buses;
  const variantBuses = liveBuses.filter((bus) => bus.direction === liveDirection);
  const transferVehicles = useMemo(() => {
    if (!transferLeg) return [];
    const source = transferIsTrain ? transferTrains : transferLive.buses;
    return source
      .filter((bus) => bus.direction === transferDirection)
      .map((bus) => ({
        ...bus,
        code: bus.code ?? transferLeg.code,
        color: bus.color ?? transferLeg.color,
        lineId: bus.lineId ?? transferLeg.lineId,
      }));
  }, [transferDirection, transferIsTrain, transferLeg, transferLive.buses, transferTrains]);
  const transferApproach = useMemo(() => {
    if (!transferLeg || !tripTimes?.transferPlate) return null;
    // The itinerary already names the vehicle the traveler can catch. The nearest
    // bus on that line is often one that passes the stop before they arrive.
    return transferVehicles.find((bus) => bus.plate === tripTimes.transferPlate) ?? null;
  }, [transferLeg, transferVehicles, tripTimes?.transferPlate]);
  const pickupPlate = activeTrip?.boarded?.plate ?? tripTimes?.plate ?? null;
  const pickupBus = pickupPlate
    ? (variantBuses.find((bus) => bus.plate === pickupPlate) ??
      liveBuses.find((bus) => bus.plate === pickupPlate) ??
      null)
    : null;
  const planningMap = Boolean(activeTrip) && (Boolean(guided) || mode === "plan");
  const rideBuses = [pickupBus, transferApproach].filter((bus): bus is LiveBus => bus != null);
  const visibleBuses = planningMap
    ? rideBuses.filter((bus, index) => rideBuses.findIndex((item) => item.plate === bus.plate) === index)
    : focusedPlate
      ? liveBuses.filter((bus) => bus.plate === focusedPlate)
      : [
          ...variantBuses,
          ...transferVehicles.filter((bus) => !variantBuses.some((item) => item.plate === bus.plate)),
        ];
  const walkSegments = useMemo(() => {
    if (!activeTrip || (!guided && mode !== "plan")) return [];
    const first = activeTrip.legs[0];
    const last = activeTrip.legs[activeTrip.legs.length - 1];
    const hops: WalkSegment[] = [];
    if (origin && !activeTrip.boarded) hops.push({ from: origin, to: first.board });
    if (activeTrip.legs.length > 1) hops.push({ from: first.alight, to: activeTrip.legs[1].board });
    if (activeDestination) hops.push({ from: last.alight, to: activeDestination });
    return hops.filter((hop) => {
      const distance = metersBetween(hop.from, hop.to);
      return distance >= MIN_WALK_METERS && distance <= MAX_WALK_METERS;
    });
  }, [activeDestination, activeTrip, guided, mode, origin]);
  const walkRoutes = useWalkRoutes(walkSegments);
  const guidePlate = activeTrip?.boarded?.plate ?? tripTimes?.plate ?? null;
  const trackedPlate = activeTrip?.boarded?.plate ?? (guided ? tripTimes?.plate : null) ?? null;
  const trackedVehicle = trackedPlate
    ? (liveBuses.find((item) => item.plate === trackedPlate) ?? null)
    : null;
  const guideVehicle = guidePlate
    ? (liveBuses.find((item) => item.plate === guidePlate) ?? null)
    : null;
  const rideServiceId = activeTrip?.legs[0]?.serviceId;
  const rideProfiles = useSpeedProfiles(rideServiceId ? [rideServiceId] : []);
  const planOnMap = Boolean(activeTrip) && (Boolean(guided) || mode === "plan");
  const locateOnUser = planOnMap && userFix != null;
  const userProbe = useMemo(
    () => (locateOnUser && userFix ? travellerProbe(userFix, rideServiceId) : null),
    [locateOnUser, rideServiceId, userFix]
  );
  // With the locate button on, the remaining ride is measured from the phone.
  const rideSubject = locateOnUser ? userProbe : trackedVehicle;
  const rideLive = activeTrip
    ? liveRideProgress(activeTrip, rideSubject, Date.now(), rideServiceId ? rideProfiles[rideServiceId] : undefined)
    : null;
  const extraServiceIds = useMemo(
    () =>
      activeTrip && (guided || mode === "plan")
        ? activeTrip.legs.map((leg) => leg.serviceId)
        : [],
    [activeTrip, guided, mode]
  );
  const tripPaths = useMemo(() => {
    if (!activeTrip || (!guided && mode !== "plan")) return [];
    const cursor =
      rideLive && !rideLive.atAlight
        ? rideLive.here
        : rideSubject && !rideLive?.atAlight
          ? rideSubject
          : null;
    const legs = activeTrip.legs.map((leg, index) => {
      if (index !== 0 || !cursor) return { color: leg.color, points: leg.path };
      const shape = pathIndexForService(leg.serviceId);
      const points = shape ? slicePathBetween(shape, cursor, leg.alight) : leg.path;
      return { color: leg.color, points: points.length > 1 ? points : leg.path };
    });
    // The connecting bus or train is still upstream of the change stop, outside the
    // ride the passenger takes. Draw that approach so the vehicle stays inside the frame.
    const nextLeg = activeTrip.legs[1];
    const approaching =
      nextLeg &&
      transferApproach &&
      metersUntilBoard(nextLeg.serviceId, nextLeg.boardIndex, transferApproach) != null
        ? transferApproach
        : null;
    if (nextLeg && approaching) {
      const shape = pathIndexForService(nextLeg.serviceId);
      const points = shape
        ? slicePathBetween(shape, approaching, nextLeg.board)
        : [approaching, nextLeg.board];
      legs.push({ color: nextLeg.color, points });
    }
    return [
      ...legs,
      ...walkRoutes.map((route) => ({ color: WALK_COLOR, points: route.points, walk: true as const })),
    ];
  }, [activeTrip, guided, mode, rideLive, rideSubject, transferApproach, walkRoutes]);
  const walkChips = useMemo(
    () =>
      walkRoutes
        .filter((route) => route.meters >= 80 && route.points.length > 1)
        .map((route) => ({
          ...midpointOf(route.points),
          label: `A pie · ${route.meters} m`,
          color: WALK_COLOR,
          mark: "chip" as const,
        })),
    [walkRoutes]
  );
  const tripPins = useMemo(() => {
    if (!guided && mode !== "plan") return [];
    const pins: { lat: number; lng: number; label: string; color: string; mark: "letter" | "chip" }[] = [];
    const close = (left?: { lat: number; lng: number } | null, right?: { lat: number; lng: number } | null) =>
      Boolean(left && right && metersBetween(left, right) < 70);

    if (activeTrip) {
      const first = activeTrip.legs[0];
      const last = activeTrip.legs[activeTrip.legs.length - 1];
      const board = first.board;
      const riding = Boolean(activeTrip.boarded) || Boolean(locateOnUser && rideLive);
      // The letter A is the trip start. Keep it there; the live vehicle must not drag it along the route.
      const nextStop = riding ? (rideLive?.next ?? board) : board;
      const startAtBoard = close(origin, board);
      const nextIsBoard = close(nextStop, board);
      const destAtStop = close(activeDestination, last.alight);

      if (origin && !startAtBoard) {
        pins.push({ lat: origin.lat, lng: origin.lng, label: "A", color: "#0f766e", mark: "letter" });
      } else if (startAtBoard && riding && !nextIsBoard) {
        pins.push({ lat: board.lat, lng: board.lng, label: "A", color: "#0f766e", mark: "letter" });
      }
      if (!(riding && rideLive?.atAlight)) {
        pins.push({
          ...nextStop,
          label:
            startAtBoard && nextIsBoard ? (riding ? "A · Siguiente" : "A · Sube") : riding ? "Siguiente" : "Sube",
          color: first.color,
          mark: "chip",
        });
      }
      if (activeTrip.legs.length > 1) {
        const changeIn =
          tripTimes?.transferWaitSeconds != null
            ? tripTimes.transferWaitSeconds - (Date.now() - tripTimes.computedAt) / 1000
            : null;
        pins.push({
          ...first.alight,
          label: changeIn != null ? `Cambio · ${formatWait(changeIn)}` : "Cambio",
          color: "#b45309",
          mark: "chip",
        });
      }
      pins.push({
        ...last.alight,
        label: destAtStop ? "B · Baja" : "Baja",
        color: last.color,
        mark: "chip",
      });
      if (activeDestination && !destAtStop) {
        pins.push({
          lat: activeDestination.lat,
          lng: activeDestination.lng,
          label: "B",
          color: "#9f1239",
          mark: "letter",
        });
      }
      return [...pins, ...walkChips].filter(
        (pin) => Number.isFinite(pin.lat) && Number.isFinite(pin.lng)
      );
    }

    if (origin) {
      pins.push({ lat: origin.lat, lng: origin.lng, label: "A", color: "#0f766e", mark: "letter" });
    }
    if (destination) {
      pins.push({
        lat: destination.lat,
        lng: destination.lng,
        label: "B",
        color: "#9f1239",
        mark: "letter",
      });
    }
    return pins.filter((pin) => Number.isFinite(pin.lat) && Number.isFinite(pin.lng));
  }, [activeDestination, activeTrip, guided, locateOnUser, mode, origin, rideLive, tripTimes, walkChips]);

  const peeking = isMobile && !sheetOpen;
  const guideShown = guided !== null;
  const peekContent =
    !peeking || nearbyOpen || guideShown
      ? null
      : mode === "plan"
        ? trip
          ? ({
              kind: "trip",
              plan: trip,
              times: tripTimes,
              bus:
                userProbe ??
                ((trip.boarded?.plate ?? tripTimes?.plate)
                  ? (liveBuses.find((item) => item.plate === (trip.boarded?.plate ?? tripTimes?.plate)) ?? null)
                  : null),
            } as const)
          : null
          : selectedLine && selectedVariant
          ? ({
              kind: "line" as const,
              line: selectedLine,
              variant: selectedVariant,
              bus: focusedPlate
                ? (variantBuses.find((item) => item.plate === focusedPlate) ??
                  liveBuses.find((item) => item.plate === focusedPlate) ??
                  null)
                : null,
            })
          : null;
  const sheetVars = {
    "--sheet-h": !isMobile || keyboardInset > 0 ? "0px" : sheetOpen ? (mode === "plan" ? SHEET_PLAN_HEIGHT : SHEET_OPEN_HEIGHT) : guideShown ? SHEET_GUIDE_HEIGHT : pickTarget ? "0px" : SHEET_ASK_HEIGHT,
    "--sheet-w": !isMobile && panelOpen ? SIDE_PANEL_WIDTH : "0px",
  } as CSSProperties;
  const sheetKey = isMobile ? (sheetOpen ? `sheet-open-${mode}` : "sheet-peek") : panelOpen ? "side-open" : "side-closed";
  const swipe = useRef<{ y: number; id: number } | null>(null);

  const handleSwipeStart = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    swipe.current = { y: event.clientY, id: event.pointerId };
  };
  const handleSwipeEnd = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = swipe.current;
    swipe.current = null;
    if (!start || start.id !== event.pointerId) return;
    const dy = event.clientY - start.y;
    if (dy <= -SWIPE_PX) setPanelOpen(true);
    else if (dy >= SWIPE_PX) setPanelOpen(false);
    else setPanelOpen((open) => !open);
  };

  const applyGpsOrigin = (fix: Fix, replace: boolean) => {
    const next = mergeFix(lastFixRef.current, fix);
    lastFixRef.current = next;
    const place = placeFromGps(next);
    setOrigin((current) => (replace || !current || isGpsPlace(current) ? place : current));
  };

  const fillGpsOrigin = (replace = false) => {
    if (guidedRef.current) return;
    const current = originRef.current;
    if (!replace && current && (current.kind === "bus" || current.kind === "train")) return;
    if (lastFixRef.current) applyGpsOrigin(lastFixRef.current, replace);
    const request = ++gpsOriginSeq.current;
    setLocatingOrigin(!lastFixRef.current);
    acquireFix({ timeoutMs: 8_000, maximumAge: 30_000 })
      .then((fix) => {
        if (request !== gpsOriginSeq.current || guidedRef.current) return;
        applyGpsOrigin(fix, replace);
      })
      .catch(() => undefined)
      .finally(() => {
        if (request === gpsOriginSeq.current) setLocatingOrigin(false);
      });
  };

  const startPlanFromVehicle = (place: TripPlace) => {
    if (guidedRef.current) return;
    gpsOriginSeq.current += 1;
    setLocatingOrigin(false);
    setOrigin(place);
    setDestination(null);
    setTrip(null);
    setGuided(null);
    setMode("plan");
    setNearbyOpen(false);
    setFocusedPlate(null);
    setPickTarget("destination");
    setPickGuard((nonce) => nonce + 1);
    setPanelOpen(false);
  };

  const startPlanToHeldPlace = (place: TripPlace, here?: UserLocation | null) => {
    if (guidedRef.current) return;
    setDestination(place);
    setTrip(null);
    setGuided(null);
    setMode("plan");
    setNearbyOpen(false);
    setFocusedPlate(null);
    setSelectedLineId(null);
    setSelectedVariantId(null);
    setPickTarget(null);
    setPanelOpen(true);
    if (here && Number.isFinite(here.lat) && Number.isFinite(here.lng)) {
      applyGpsOrigin(here, true);
    }
    fillGpsOrigin(true);
  };

  const handleSelectLine = (lineId: string, variantId?: string, plate?: string) => {
    if (lineId === selectedLineId && !variantId) {
      startTransition(() => {
        setSelectedLineId(null);
        setSelectedVariantId(null);
        setFocusedPlate(null);
      });
      return;
    }
    const line = lines.find((item) => item.id === lineId);
    const variant =
      line?.variants.find((item) => item.id === variantId) ?? line?.variants[0];
    startTransition(() => {
      setMode("lines");
      setNearbyOpen(false);
      setSelectedLineId(lineId);
      setSelectedVariantId(variant?.id ?? null);
      setFocusedPlate(plate ?? null);
      setBusFocusToken((token) => token + 1);
      setPanelOpen(true);
    });
  };

  const focusBus = (plate: string | null) => {
    setFocusedPlate(plate);
    if (plate) setBusFocusToken((token) => token + 1);
  };

  const stopGuide = () => {
    setGuided(null);
    setMode("plan");
    setPanelOpen(true);
  };

  const handleQueryChange = (value: string) => {
    setQuery(value);
    if (value.trim()) setPanelOpen(true);
  };

  return (
    <div className="fixed inset-0 overflow-hidden text-foreground" style={sheetVars}>
      <div ref={mapRef} className="absolute inset-0 z-0 overflow-hidden">
        <RouteMap
          line={mapLine}
          variant={mapVariant}
          extraServiceIds={extraServiceIds}
          showContextStops={
            !(
              (activeTrip && (guided || mode === "plan")) ||
              Boolean(guided ? trackedPlate : focusedPlate)
            ) || Boolean(pickTarget)
          }
          buses={visibleBuses}
          tripPaths={tripPaths}
          tripPins={tripPins}
          onSelectLine={guided ? undefined : handleSelectLine}
          onClearLine={
            guided || mode === "plan"
              ? undefined
              : () => {
                  if (!selectedLineId && !focusedPlate) return;
                  startTransition(() => {
                    setSelectedLineId(null);
                    setSelectedVariantId(null);
                    setFocusedPlate(null);
                  });
                }
          }
          pickTarget={guided ? null : pickTarget}
          pickGuard={pickGuard}
          onPlanFromVehicle={guided ? undefined : startPlanFromVehicle}
          freezeView={Boolean(guided)}
          onUserLocation={(location) => {
            if (location) lastFixRef.current = mergeFix(lastFixRef.current, location);
            setUserFix(location);
          }}
          onPickPlace={(place) => {
            if (guided) return;
            if (pickTarget === "origin") {
              gpsOriginSeq.current += 1;
              setLocatingOrigin(false);
              setOrigin(place);
              if (!destination) {
                setPickTarget("destination");
                return;
              }
            } else if (pickTarget === "destination") {
              if (mode !== "plan") {
                startPlanToHeldPlace(place);
                return;
              }
              setDestination(place);
              if (!origin) {
                fillGpsOrigin(true);
                setPickTarget(null);
                setPanelOpen(true);
                return;
              }
            }
            setPickTarget(null);
            setPanelOpen(true);
          }}
          onCancelPick={() => {
            const abortVehicle =
              (origin?.kind === "bus" || origin?.kind === "train") && !destination;
            setPickTarget(null);
            if (abortVehicle) {
              setOrigin(null);
              setTrip(null);
              setMode("lines");
              setPanelOpen(false);
              return;
            }
            setPanelOpen(true);
          }}
          liveOffline={live.offline}
          focusPlate={guided ? trackedPlate : focusedPlate}
          busFocusToken={busFocusToken}
          stopRequest={stopRequest}
          sheetKey={sheetKey}
          onStopOpen={() => {
            if (isMobile) setPanelOpen(false);
          }}
          cameraToken={`${origin?.id ?? ""}|${destination?.id ?? ""}|${activeTrip?.id ?? ""}|${transferApproach?.plate ?? ""}|${selectedLineId ?? ""}|${resolvedVariantId ?? ""}|${focusedPlate ?? ""}|${cameraNonce}|${busFocusToken}|${panelOpen ? "open" : "closed"}`}
        />
      </div>

      <div className="pointer-events-none fixed inset-0 z-10">
      {!panelOpen && !guided && (
        <button
          type="button"
          onClick={() => {
            setPickTarget(null);
            setPanelOpen(true);
          }}
          className="pointer-events-auto absolute top-[max(0.75rem,env(safe-area-inset-top))] left-[max(0.75rem,env(safe-area-inset-left))] z-40 flex size-10 items-center justify-center rounded-full bg-background/80 text-muted-foreground shadow-md ring-1 ring-black/5 backdrop-blur-xl transition-colors hover:text-foreground dark:ring-white/10"
          aria-label={mode === "plan" ? "Ver viaje" : "Ver líneas"}
        >
          <List className="size-4" />
        </button>
      )}

      {guided && !panelOpen && (
        <div
          className={cn(
            "pointer-events-none absolute z-30 transition-[bottom] duration-200",
            "inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] flex justify-center",
            "md:inset-x-0 md:top-4 md:bottom-auto"
          )}
        >
          <div className="pointer-events-auto w-full overflow-hidden rounded-full bg-background shadow-md ring-1 ring-black/10 md:w-[min(28rem,calc(100%-3rem))] dark:ring-white/15">
            <TripGuide
              key={guided.plan.id}
              guided={guided}
              vehicle={guideVehicle}
              userFix={locateOnUser ? userFix : null}
              compact
              onStop={stopGuide}
              onExpand={() => setPanelOpen(true)}
            />
          </div>
        </div>
      )}

      {!guided && !pickTarget && (mode === "lines" || (isMobile && !sheetOpen)) && (
        <div
          className={cn(
            "pointer-events-none absolute z-30 transition-[bottom] duration-200",
            "inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] flex flex-col items-stretch",
            "md:inset-x-0 md:top-4 md:bottom-auto md:items-center md:pl-[var(--sheet-w,0px)]"
          )}
          style={
            isMobile && keyboardInset > 0
              ? { bottom: keyboardInset + 12 }
              : undefined
          }
        >
          <div className="pointer-events-auto w-full md:w-[min(28rem,calc(100%-var(--sheet-w,0px)-3rem))]">
            <DestinationAsk
              picking={false}
              suggestionsAbove={isMobile}
              onPick={() => {
                setPickTarget("destination");
                setPanelOpen(false);
              }}
              onSelect={startPlanToHeldPlace}
            />
          </div>
        </div>
      )}

      <aside
        className={cn(
          "pointer-events-auto z-20 flex flex-col overflow-hidden border-border/50 bg-background/80 shadow-sm backdrop-blur-2xl transition-[height,transform,opacity] duration-200",
          "max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:rounded-t-3xl max-md:border-t",
          keyboardInset === 0 && "max-md:pb-[env(safe-area-inset-bottom)]",
          sheetOpen
            ? mode === "plan"
              ? "max-md:h-[calc(min(58dvh,34rem)+env(safe-area-inset-bottom))]"
              : "max-md:h-[min(50dvh,32rem)]"
            : "max-md:pointer-events-none max-md:h-0 max-md:border-transparent max-md:opacity-0",
          "md:absolute md:top-3 md:left-3 md:bottom-3 md:w-[min(calc(100%-1.5rem),20rem)] md:rounded-2xl md:border-border/30 md:shadow-md md:ring-1 md:ring-black/5 md:dark:ring-white/10",
          panelOpen
            ? "md:translate-x-0 md:opacity-100"
            : "md:pointer-events-none md:-translate-x-[calc(100%+1.5rem)] md:opacity-0"
        )}
        style={
          keyboardInset > 0 && sheetOpen
            ? {
                bottom: keyboardInset,
                height: `min(34rem, calc(100dvh - ${keyboardInset}px))`,
                paddingBottom: 0,
              }
            : undefined
        }
      >
        <button
          type="button"
          className="flex h-5 w-full shrink-0 touch-none items-center justify-center md:hidden"
          aria-label={sheetOpen ? "Reducir panel" : "Ampliar panel"}
          onPointerDown={handleSwipeStart}
          onPointerUp={handleSwipeEnd}
          onPointerCancel={() => {
            swipe.current = null;
          }}
          onClick={(event) => {
            // Pointer input is handled above; this keeps keyboard activation working.
            if (event.detail === 0) setPanelOpen((open) => !open);
          }}
        >
          <span className="h-1 w-10 rounded-full bg-foreground/25" />
        </button>

        <div className={cn("flex shrink-0 items-center gap-2 px-3 pt-1 pb-1 md:pt-3", mode === "plan" && "max-md:hidden")}>
          {mode === "plan" ? (
            <>
              <button
                type="button"
                disabled={Boolean(guided)}
                aria-label="Volver a líneas"
                onClick={() => {
                  if (guided) return;
                  setMode("lines");
                  setPickTarget(null);
                }}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              >
                <ChevronLeft className="size-4" />
              </button>
              <span className="text-[13px] font-medium">Viaje</span>
            </>
          ) : (
            <span className="text-[13px] text-muted-foreground">Líneas</span>
          )}
          <span className="min-w-0 flex-1" />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Cerrar panel"
            onClick={() => setPanelOpen(false)}
          >
            <PanelLeftClose className="size-4" />
          </Button>
        </div>

        {guideShown && guided && panelOpen && (
          <TripGuide
            key={guided.plan.id}
            guided={guided}
            vehicle={guideVehicle}
            userFix={locateOnUser ? userFix : null}
            compact={false}
            onStop={stopGuide}
            onExpand={() => setPanelOpen(true)}
          />
        )}
        {peekContent && <PeekSummary {...peekContent} onExpand={() => setPanelOpen(true)} />}

        <div className={cn("contents", (peekContent || guideShown) && "hidden")}>
        {mode === "plan" ? (
          <div
            className="min-h-0 flex-1"
            onFocusCapture={() => setPanelOpen(true)}
          >
            <TripPlanner
              selectedId={trip?.id ?? null}
              origin={origin}
              destination={destination}
              pickTarget={pickTarget}
              locatingOrigin={locatingOrigin}
              onOrigin={(place) => {
                if (guided) return;
                gpsOriginSeq.current += 1;
                setLocatingOrigin(false);
                setOrigin(place);
                if (place) setPickTarget(null);
              }}
              onDestination={(place) => {
                if (guided) return;
                setDestination(place);
                if (place) {
                  setPickTarget(null);
                  if (!originRef.current) fillGpsOrigin(true);
                }
              }}
              onPickTarget={(target) => {
                if (guided) return;
                setPickTarget(target);
                if (target) setPanelOpen(false);
              }}
              onSelect={handleTripSelect}
              onTimes={(times) => {
                if (guidedRef.current) return;
                setTripTimes(times);
              }}
              vehicles={liveBuses}
              traveller={userProbe}
              onClose={() => {
                gpsOriginSeq.current += 1;
                setLocatingOrigin(false);
                setOrigin(null);
                setDestination(null);
                setTrip(null);
                setTripTimes(null);
                setMode("lines");
                setPickTarget(null);
                setPanelOpen(false);
              }}
              onStart={(plan, to, times) => {
                setGuided({ plan, destination: to, times });
                setTrip(plan);
                setTripTimes(times);
                setPickTarget(null);
                setPanelOpen(false);
              }}
            />
          </div>
        ) : (
          <>
            <div className={cn("shrink-0 space-y-1.5 px-3 pb-2", mobileDetail && !searching && "max-md:hidden")}>
              <RouteSearch
                resultCount={filteredLines.length + plateHits.length}
                query={query}
                onQueryChange={handleQueryChange}
                onFocus={() => setPanelOpen(true)}
              />
              {!nearbyOpen && !searching && (
                <button
                  type="button"
                  onClick={() => {
                    setNearbyOpen(true);
                    setPanelOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground md:py-0"
                >
                  <MapPin className="size-3.5" />
                  Paraderos cerca de mí
                </button>
              )}
            </div>

            {nearbyOpen && !searching ? (
              <NearbyStops
                onClose={() => setNearbyOpen(false)}
                onOpenStop={(stop) => {
                  setStopRequest((current) => ({ stop, nonce: (current?.nonce ?? 0) + 1 }));
                  if (isMobile) setPanelOpen(false);
                }}
              />
            ) : (
            <div
              className={cn(
                "min-h-0 overflow-hidden",
                selectedLine ? "max-h-[38%] flex-1" : "flex-1",
                mobileDetail && "max-md:hidden"
              )}
            >
              <RouteList
                key={query.trim() ? "search" : "all"}
                lines={query.trim() ? filteredLines : lines}
                plateHits={query.trim() ? plateHits : []}
                pending={searchingPlates && fleet.status === "loading"}
                selectedLineId={selectedLineId}
                onSelectLine={handleSelectLine}
              />
            </div>
            )}

            {selectedLine && resolvedVariantId && (
              <div className="flex min-h-0 flex-1 flex-col">
                <RouteDetail
                  key={`${selectedLine.id}-${resolvedVariantId}`}
                  line={selectedLine}
                  selectedVariantId={resolvedVariantId}
                  onSelectVariant={(variantId) => {
                    startTransition(() => {
                      setFocusedPlate(null);
                      setSelectedVariantId(variantId);
                    });
                  }}
                  onClose={() => {
                    startTransition(() => {
                      setSelectedLineId(null);
                      setSelectedVariantId(null);
                      setFocusedPlate(null);
                    });
                  }}
                  buses={variantBuses}
                  liveStatus={selectedLine.mode === "train" ? "live" : live.status}
                  focusPlate={focusedPlate}
                  onFocusPlate={focusBus}
                  onPlanFrom={(bus: LiveBus) =>
                    startPlanFromVehicle(
                      placeFromVehicle(bus, {
                        serviceId: resolvedVariantId ?? undefined,
                        code: selectedLine?.code,
                      })
                    )
                  }
                  className="max-md:border-t-0"
                />
              </div>
            )}
          </>
        )}
        </div>
      </aside>
      </div>
    </div>
  );
}

function useMobileViewport() {
  const mapRef = useRef<HTMLDivElement>(null);
  const [inset, setInset] = useState(0);

  useEffect(() => {
    const node = mapRef.current;
    const viewport = window.visualViewport;
    let layoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
    let layoutWidth = document.documentElement.clientWidth;

    const mobile = () => window.matchMedia("(max-width: 767px)").matches;

    const pinMap = (keyboardOpen: boolean) => {
      if (!node) return;
      if (!mobile()) {
        node.style.width = "";
        node.style.height = "";
        return;
      }
      if (!keyboardOpen) {
        layoutWidth = document.documentElement.clientWidth;
        layoutHeight = Math.max(
          layoutHeight,
          window.innerHeight,
          document.documentElement.clientHeight
        );
      }
      node.style.width = `${layoutWidth}px`;
      node.style.height = `${layoutHeight}px`;
    };

    const sync = () => {
      window.scrollTo(0, 0);
      if (!mobile()) {
        pinMap(false);
        setInset(0);
        return;
      }
      const visible = viewport
        ? viewport.height + viewport.offsetTop
        : window.innerHeight;
      const next = Math.round(layoutHeight - visible);
      const keyboardOpen = next > 48;
      pinMap(keyboardOpen);
      setInset(keyboardOpen ? next : 0);
    };

    const resetLayout = () => {
      layoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
      layoutWidth = document.documentElement.clientWidth;
      sync();
    };

    sync();
    viewport?.addEventListener("resize", sync);
    viewport?.addEventListener("scroll", sync);
    window.addEventListener("resize", sync);
    window.addEventListener("orientationchange", resetLayout);
    window.addEventListener("focusin", sync);
    window.addEventListener("focusout", sync);
    return () => {
      viewport?.removeEventListener("resize", sync);
      viewport?.removeEventListener("scroll", sync);
      window.removeEventListener("resize", sync);
      window.removeEventListener("orientationchange", resetLayout);
      window.removeEventListener("focusin", sync);
      window.removeEventListener("focusout", sync);
    };
  }, []);

  return { inset, mapRef };
}
