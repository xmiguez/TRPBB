import { BUS_LINES } from "@/lib/routes";
import { buildPathIndex, type PathIndex } from "@/lib/predict-bus";

const byService = new Map<string, PathIndex | null>();
let pathsById: Map<string, { lat: number; lng: number }[]> | null = null;

function variantPaths() {
  if (!pathsById) {
    pathsById = new Map();
    for (const line of BUS_LINES) {
      for (const variant of line.variants) {
        pathsById.set(variant.id, variant.path);
      }
    }
  }
  return pathsById;
}

/** Road geometry of a service ("10A-I"), indexed for distance-along-route lookups. */
export function pathIndexForService(serviceId: string) {
  if (!serviceId) return null;
  if (byService.has(serviceId)) return byService.get(serviceId) ?? null;
  const path = variantPaths().get(serviceId);
  const index = path ? buildPathIndex(path) : null;
  byService.set(serviceId, index);
  return index;
}
