import type { MetadataRoute } from "next";
import { BROWSER_CHROME } from "@/lib/browser-chrome";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TRPBB · Micros del Gran Concepción",
    short_name: "TRPBB",
    description:
      "Micros en vivo, recorridos y planificador de viajes del Gran Concepción.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    lang: "es-CL",
    background_color: BROWSER_CHROME.light,
    theme_color: BROWSER_CHROME.light,
    icons: [
      { src: "/pwa-icon/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/pwa-icon/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
