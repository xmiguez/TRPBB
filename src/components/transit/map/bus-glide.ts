import type { Marker } from "mapbox-gl";
import type { RefObject } from "react";
import { isUserZooming } from "@/components/transit/map/html-markers";
import { glideStep, locateOnPath, pointAlongPath, type PathIndex, type PredictedBus } from "@/lib/predict-bus";

const GLIDE_TAU_S = 3;
const GLIDE_MAX_SPEED = 14;
const GLIDE_SNAP_M = 600;
const GLIDE_REST_M = 0.4;
const GLIDE_HOLD_M = 60;
const HEADING_LOOKAHEAD_M = 10;
const HEADING_EASE = 6;
const METERS_PER_DEG_LAT = 110_540;
const METERS_PER_DEG_LNG = 111_320;

type Glider = {
  markerRef: RefObject<Marker | null>;
  target: PredictedBus;
  shown: { lat: number; lng: number };
  along: { path: PathIndex; value: number; speed: number } | null;
  turn: { value: number; applied: number; el: HTMLElement | null };
};

const gliders = new Set<Glider>();
let raf = 0;
let last = 0;

function stepGlider(glider: Glider, dt: number) {
  const marker = glider.markerRef.current;
  if (!marker || dt <= 0) return;

  const goal = glider.target;
  const glide = goal.glide;

  if (glide) {
    if (glider.along?.path !== glide.path) {
      const located = locateOnPath(glide.path, glider.shown);
      glider.along = {
        path: glide.path,
        value: located.dist <= GLIDE_SNAP_M ? located.along : glide.along,
        speed: glide.speed,
      };
    }
    const stepped = glideStep(
      glider.along.value,
      glider.along.speed,
      glide.along,
      glide.speed,
      dt
    );
    glider.along.value = stepped.along;
    glider.along.speed = stepped.speed;
    const { point } = pointAlongPath(glide.path, stepped.along);
    const ahead = pointAlongPath(glide.path, stepped.along + HEADING_LOOKAHEAD_M).heading;
    const turn = glider.turn;
    const diff = ((((ahead - turn.value) % 360) + 540) % 360) - 180;
    const value = turn.value + diff * (1 - Math.exp(-dt * HEADING_EASE));
    const rotor = marker.getElement()?.querySelector<HTMLElement>("[data-rot]") ?? null;
    if (rotor && (rotor !== turn.el || Math.abs(value - turn.applied) > 0.5)) {
      rotor.style.transform = `rotate(${value}deg)`;
      turn.applied = value;
    }
    turn.value = value;
    turn.el = rotor;
    const moved =
      Math.abs(point.lat - glider.shown.lat) > 1e-7 ||
      Math.abs(point.lng - glider.shown.lng) > 1e-7;
    if (!moved) return;
    glider.shown = point;
    marker.setLngLat([point.lng, point.lat]);
    return;
  }

  glider.along = null;
  const from = glider.shown;
  const mx = METERS_PER_DEG_LNG * Math.cos((from.lat * Math.PI) / 180);
  const dx = (goal.lng - from.lng) * mx;
  const dy = (goal.lat - from.lat) * METERS_PER_DEG_LAT;
  const dist = Math.hypot(dx, dy);
  if (dist < 0.01) return;

  const heading = (goal.bearing * Math.PI) / 180;
  const forward = dx * Math.sin(heading) + dy * Math.cos(heading);
  if (forward < 0 && dist < GLIDE_HOLD_M) return;

  if (dist > GLIDE_SNAP_M || dist < GLIDE_REST_M) {
    glider.shown = { lat: goal.lat, lng: goal.lng };
  } else {
    const speed = Math.min(GLIDE_MAX_SPEED, dist / GLIDE_TAU_S);
    const k = Math.min(dist, speed * dt) / dist;
    glider.shown = {
      lat: from.lat + (dy * k) / METERS_PER_DEG_LAT,
      lng: from.lng + (dx * k) / mx,
    };
  }
  marker.setLngLat([glider.shown.lng, glider.shown.lat]);
}

function loop(time: number) {
  raf = window.requestAnimationFrame(loop);
  const dt = Math.min((time - last) / 1000, 0.25);
  last = time;
  if (dt <= 0 || isUserZooming()) return;
  for (const glider of gliders) stepGlider(glider, dt);
}

function ensureLoop() {
  if (raf || gliders.size === 0) return;
  last = performance.now();
  raf = window.requestAnimationFrame(loop);
}

function stopIfIdle() {
  if (gliders.size > 0 || !raf) return;
  window.cancelAnimationFrame(raf);
  raf = 0;
}

export function createBusGlider(
  markerRef: RefObject<Marker | null>,
  bus: PredictedBus
): Glider {
  return {
    markerRef,
    target: bus,
    shown: { lat: bus.lat, lng: bus.lng },
    along: null,
    turn: { value: bus.bearing || 0, applied: Number.NaN, el: null },
  };
}

export function startBusGlider(glider: Glider) {
  gliders.add(glider);
  ensureLoop();
  return () => {
    gliders.delete(glider);
    stopIfIdle();
  };
}
