import type { Marker } from "mapbox-gl";
import type { RefObject } from "react";
import { isMapZooming } from "@/components/transit/map/html-markers";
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
  needsPaint: boolean;
};

type GlideMemory = {
  shown: { lat: number; lng: number };
  along: Glider["along"];
  turn: number;
  at: number;
};

const gliders = new Set<Glider>();
const memory = new Map<string, GlideMemory>();
const MEMORY_MS = 120_000;
let raf = 0;
let last = 0;
let viewBearing = 0;

/** Geographic heading drawn on a map whose "up" is `viewBearing` degrees from north. */
export function vehicleScreenHeading(geographic: number, bearing = viewBearing) {
  return geographic - bearing;
}

/** Keep route-aligned vehicles pointing along the path when the map bearing changes. */
export function setVehicleViewBearing(bearing: number) {
  if (!Number.isFinite(bearing)) return;
  if (Math.abs(bearing - viewBearing) < 0.05) return;
  viewBearing = bearing;
  for (const glider of gliders) paintGlider(glider);
}

export function refreshVehicleHeadings() {
  for (const glider of gliders) paintGlider(glider);
}

function remember(glider: Glider) {
  memory.set(glider.target.plate, {
    shown: glider.shown,
    along: glider.along,
    turn: glider.turn.value,
    at: Date.now(),
  });
}

function pruneMemory() {
  const cutoff = Date.now() - MEMORY_MS;
  for (const [plate, item] of memory) {
    if (item.at < cutoff) memory.delete(plate);
  }
}

/** Last on-screen position for this plate, so a remount after a GPS zoom does not jump. */
export function busGlideOrigin(bus: PredictedBus) {
  const saved = memory.get(bus.plate);
  if (!saved || Date.now() - saved.at > MEMORY_MS) return { lat: bus.lat, lng: bus.lng };
  return saved.shown;
}

function paintGlider(glider: Glider) {
  const marker = glider.markerRef.current;
  if (!marker) return;
  glider.needsPaint = false;
  marker.setLngLat([glider.shown.lng, glider.shown.lat]);
  const turn = glider.turn;
  const rotor = marker.getElement()?.querySelector<HTMLElement>("[data-rot]") ?? null;
  const screen = vehicleScreenHeading(turn.value);
  const stale = !Number.isFinite(turn.applied) || Math.abs(screen - turn.applied) > 0.5;
  if (rotor && (rotor !== turn.el || stale)) {
    rotor.style.transform = `rotate(${screen}deg)`;
    turn.applied = screen;
  }
  turn.el = rotor;
}

function stepGlider(glider: Glider, dt: number, write: boolean) {
  const goal = glider.target;
  const glide = goal.glide;

  if (dt > 0 && glide) {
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
    turn.value += diff * (1 - Math.exp(-dt * HEADING_EASE));
    if (Math.abs(diff) > 0.5) glider.needsPaint = true;
    const moved =
      Math.abs(point.lat - glider.shown.lat) > 1e-7 ||
      Math.abs(point.lng - glider.shown.lng) > 1e-7;
    if (moved) {
      glider.shown = point;
      glider.needsPaint = true;
    }
  } else if (dt > 0) {
    glider.along = null;
    const turn = glider.turn;
    if (Number.isFinite(goal.bearing)) {
      const diff = ((((goal.bearing - turn.value) % 360) + 540) % 360) - 180;
      if (Math.abs(diff) > 0.5) {
        turn.value += diff * (1 - Math.exp(-dt * HEADING_EASE));
        glider.needsPaint = true;
      }
    }
    const from = glider.shown;
    const mx = METERS_PER_DEG_LNG * Math.cos((from.lat * Math.PI) / 180);
    const dx = (goal.lng - from.lng) * mx;
    const dy = (goal.lat - from.lat) * METERS_PER_DEG_LAT;
    const dist = Math.hypot(dx, dy);
    if (dist >= 0.01) {
      const heading = (goal.bearing * Math.PI) / 180;
      const forward = dx * Math.sin(heading) + dy * Math.cos(heading);
      if (!(forward < 0 && dist < GLIDE_HOLD_M)) {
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
        glider.needsPaint = true;
      }
    }
  }

  remember(glider);
  if (write && glider.needsPaint) paintGlider(glider);
}

/** One integration step. `write` false keeps the new position without touching the marker. */
export function advanceBusGlider(glider: Glider, dt: number, write: boolean) {
  stepGlider(glider, dt, write);
}

function loop(time: number) {
  raf = window.requestAnimationFrame(loop);
  const dt = Math.min((time - last) / 1000, 0.25);
  last = time;
  if (dt <= 0) return;
  // A GPS follow zooms the camera. Keep integrating through that zoom and paint
  // when it ends, so the on-screen position is the one we already computed.
  const write = !isMapZooming();
  for (const glider of gliders) stepGlider(glider, dt, write);
  if (memory.size > gliders.size + 32) pruneMemory();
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
  const saved = memory.get(bus.plate);
  if (!saved || Date.now() - saved.at > MEMORY_MS) {
    return {
      markerRef,
      target: bus,
      shown: { lat: bus.lat, lng: bus.lng },
      along: null,
      turn: { value: bus.bearing || 0, applied: Number.NaN, el: null },
      needsPaint: false,
    };
  }
  return {
    markerRef,
    target: bus,
    shown: saved.shown,
    along: saved.along,
    turn: { value: saved.turn, applied: Number.NaN, el: null },
    needsPaint: true,
  };
}

export function startBusGlider(glider: Glider) {
  gliders.add(glider);
  ensureLoop();
  return () => {
    remember(glider);
    gliders.delete(glider);
    stopIfIdle();
  };
}
