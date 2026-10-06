import raw from "@/data/cameras.json";

export type TrafficCamera = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** Direct URL of a still image that the source refreshes on its own. */
  imageUrl?: string;
  /** Live video player (iframe) used instead of a still image. */
  embedUrl?: string;
  /** Seconds between reloads of the image. */
  refreshSeconds?: number;
  /** Who publishes the image; shown as credit. */
  source?: string;
  /** Page of the source, for cameras that only offer an embedded player. */
  pageUrl?: string;
  /** The URL carries an expiring token: it can't take extra query parameters. */
  signed?: boolean;
};

function isCamera(value: unknown): value is TrafficCamera {
  const item = value as Partial<TrafficCamera> | null;
  return (
    !!item &&
    typeof item.id === "string" &&
    typeof item.name === "string" &&
    Number.isFinite(item.lat) &&
    Number.isFinite(item.lng) &&
    [item.imageUrl, item.embedUrl].some(
      (url) => typeof url === "string" && /^https:\/\//.test(url)
    )
  );
}

export const CAMERAS: TrafficCamera[] = (raw as unknown[]).filter(isCamera);

export const DEFAULT_CAMERA_REFRESH_SECONDS = 15;
