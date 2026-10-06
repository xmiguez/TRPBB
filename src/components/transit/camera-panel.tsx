"use client";

import { useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import { DEFAULT_CAMERA_REFRESH_SECONDS, type TrafficCamera } from "@/lib/cameras";

export function CameraPanel({
  camera,
  onClose,
}: {
  camera: TrafficCamera;
  onClose: () => void;
}) {
  const [tick, setTick] = useState(() => Date.now());
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const seconds = Math.max(5, camera.refreshSeconds ?? DEFAULT_CAMERA_REFRESH_SECONDS);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setFailedKey(null);
      setTick(Date.now());
    }, seconds * 1000);
    return () => window.clearInterval(id);
  }, [seconds, camera.id]);

  const base = camera.imageUrl ?? "";
  const src = camera.signed ? base : `${base}${base.includes("?") ? "&" : "?"}_=${tick}`;
  const failed = failedKey === camera.id;

  return (
    <div className="absolute inset-x-3 bottom-[calc(var(--sheet-h,0px)+0.75rem)] z-[560] overflow-hidden rounded-2xl border border-border/50 bg-background/95 shadow-lg backdrop-blur-xl md:inset-x-auto md:bottom-3 md:left-3 md:w-[22rem]">
      <div className="flex items-start gap-2 px-3 pt-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{camera.name}</p>
          <p className="text-[11px] text-muted-foreground">
            {camera.embedUrl
              ? "Video en vivo"
              : `Imagen del momento · se actualiza cada ${
                  seconds >= 60 ? `${Math.round(seconds / 60)} min` : `${seconds} s`
                }`}
            {camera.source ? ` · ${camera.source}` : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar cámara"
          className="rounded-full p-1.5 text-muted-foreground transition-colors hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>
      <div className="m-3 mt-2 aspect-video overflow-hidden rounded-xl bg-muted">
        {camera.embedUrl ? (
          <iframe
            key={camera.id}
            src={camera.embedUrl}
            title={camera.name}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="h-full w-full border-0"
          />
        ) : failed ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">
            La cámara no responde por ahora.
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={camera.id}
            src={src}
            alt={`Vista en vivo: ${camera.name}`}
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
            onLoad={() => setFailedKey(null)}
            onError={() => setFailedKey(camera.id)}
          />
        )}
      </div>
      {camera.pageUrl && (
        <a
          href={camera.pageUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mx-3 mb-3 -mt-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
        >
          Abrir en el sitio de origen <ExternalLink className="size-3" />
        </a>
      )}
    </div>
  );
}
