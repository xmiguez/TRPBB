import type * as LeafletNS from "leaflet";

type GestureMap = {
  _zooming?: boolean;
  _animatingZoom?: boolean;
};

type LeafletGlobal = typeof LeafletNS & {
  default?: typeof LeafletNS;
  Map: { prototype: { setBearing?: (theta: number) => void } };
  Renderer: {
    prototype: {
      getEvents: () => Record<string, () => void>;
      _update: () => void;
    };
  };
  Canvas?: { prototype: { _update: () => void } };
  SVG?: { prototype: { _update: () => void } };
};

function leafletFrom(mod: LeafletGlobal) {
  return (mod.default ?? mod) as LeafletGlobal;
}

function hasRotate(L: LeafletGlobal) {
  return typeof L.Map.prototype.setBearing === "function";
}

function gestureActive(map?: GestureMap) {
  return Boolean(map?._zooming || map?._animatingZoom);
}

function patchRotateVectorSync(L: LeafletGlobal) {
  const renderer = L.Renderer?.prototype;
  if (!renderer?.getEvents) return;

  const originalGetEvents = renderer.getEvents;
  renderer.getEvents = function (this: {
    _map?: GestureMap;
    _update: () => void;
    _rotateRedraw?: number;
  }) {
    const events = originalGetEvents.apply(this);
    events.rotate = () => {
      if (gestureActive(this._map)) return;
      window.clearTimeout(this._rotateRedraw);
      this._rotateRedraw = window.setTimeout(() => this._update(), 140);
    };
    return events;
  };

  const originalUpdate = renderer._update;
  renderer._update = function (this: { _map?: GestureMap }) {
    if (gestureActive(this._map)) return;
    return originalUpdate.apply(this);
  };

  for (const ctor of [L.Canvas, L.SVG]) {
    if (!ctor?.prototype?._update) continue;
    const original = ctor.prototype._update;
    ctor.prototype._update = function (this: { _map?: GestureMap }) {
      if (gestureActive(this._map)) return;
      return original.apply(this);
    };
  }
}

export async function loadLeafletRotate() {
  const leaflet = leafletFrom((await import("leaflet")) as LeafletGlobal);
  const root = globalThis as typeof globalThis & { L: LeafletGlobal };
  root.L = leaflet;
  if (!hasRotate(leaflet)) {
    try {
      await import("leaflet-rotate");
    } catch {
      // Bundlers may not expose the global `L` that this plugin expects.
    }
  }
  if (!hasRotate(leaflet)) {
    const response = await fetch("/vendor/leaflet-rotate.js");
    if (!response.ok) {
      throw new Error("No se pudo cargar leaflet-rotate");
    }
    const code = await response.text();
    new Function("L", code)(leaflet);
  }
  patchRotateVectorSync(leaflet);
}
