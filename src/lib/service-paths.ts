import { BUS_LINES } from "@/lib/routes";
import { buildPathIndex, type PathIndex } from "@/lib/predict-bus";

const byService = new Map<string, PathIndex | null>();

/** Road geometry of a service ("10A-I"), indexed for distance-along-route lookups. */
export function pathIndexForService(serviceId: string) {
  if (byService.size === 0) {
    for (const line of BUS_LINES) {
      for (const variant of line.variants) {
        byService.set(variant.id, buildPathIndex(variant.path));
      }
    }
  }
  return byService.get(serviceId) ?? null;
}
