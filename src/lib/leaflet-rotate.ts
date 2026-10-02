import type * as LeafletNS from "leaflet";

type LeafletGlobal = typeof LeafletNS & {
  default?: typeof LeafletNS;
  Map: { prototype: { setBearing?: (theta: number) => void } };
};

function leafletFrom(mod: LeafletGlobal) {
  return (mod.default ?? mod) as LeafletGlobal;
}

function hasRotate(L: LeafletGlobal) {
  return typeof L.Map.prototype.setBearing === "function";
}

type LeafletWithRenderer = LeafletGlobal & {
  Renderer: { include: (props: object) => void };
  Browser: { any3d?: boolean };
  DomUtil: {
    setTransform: (el: HTMLElement, offset: unknown, scale?: number) => void;
    setPosition: (el: HTMLElement, offset: unknown) => void;
  };
};

function patchRotatedVectorZoom(L: LeafletGlobal) {
  const leaflet = L as LeafletWithRenderer;
  if (!leaflet.Renderer?.include) return;

  leaflet.Renderer.include({
    _onAnimZoom(ev: { center: unknown; zoom: number }) {
      if (this._map._rotate) return;
      this._updateTransform(ev.center, ev.zoom);
    },
    _onZoom() {
      if (this._map._rotate) {
        this._reset();
        return;
      }
      this._updateTransform(this._map.getCenter(), this._map.getZoom());
    },
    _updateTransform(center: unknown, zoom: number) {
      const map = this._map;
      const scale = map.getZoomScale(zoom, this._zoom);
      const viewHalf = map.getSize().multiplyBy(0.5 + this.options.padding);
      const currentCenterPoint = map.project(this._center, zoom);
      const topLeftOffset = viewHalf
        .multiplyBy(-scale)
        .add(currentCenterPoint)
        .subtract(map._getNewPixelOrigin(center, zoom));

      if (leaflet.Browser.any3d) {
        leaflet.DomUtil.setTransform(this._container, topLeftOffset, scale);
      } else {
        leaflet.DomUtil.setPosition(this._container, topLeftOffset);
      }
    },
  });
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

  patchRotatedVectorZoom(leaflet);
}
