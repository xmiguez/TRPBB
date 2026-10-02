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

export async function loadLeafletRotate() {
  const leaflet = leafletFrom((await import("leaflet")) as LeafletGlobal);
  const root = globalThis as typeof globalThis & { L: LeafletGlobal };
  root.L = leaflet;
  if (hasRotate(leaflet)) return;

  try {
    await import("leaflet-rotate");
  } catch {
    // Bundlers may not expose the global `L` that this plugin expects.
  }
  if (hasRotate(leaflet)) return;

  const response = await fetch("/vendor/leaflet-rotate.js");
  if (!response.ok) {
    throw new Error("No se pudo cargar leaflet-rotate");
  }
  const code = await response.text();
  // Plugin is an IIFE that reads `L` from the surrounding scope.
  new Function("L", code)(leaflet);
}
