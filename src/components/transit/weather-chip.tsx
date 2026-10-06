"use client";

import { useEffect, useState } from "react";
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  Moon,
  Snowflake,
  Sun,
  Wind,
} from "lucide-react";
import type { Weather } from "@/lib/weather";

const ICONS = {
  sun: Sun,
  moon: Moon,
  "cloud-sun": CloudSun,
  cloud: Cloud,
  fog: CloudFog,
  rain: CloudRain,
  snow: Snowflake,
  storm: CloudLightning,
} as const;

export function WeatherChip({ className }: { className?: string }) {
  const [weather, setWeather] = useState<Weather | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (document.hidden) return;
      try {
        const response = await fetch("/api/weather");
        if (!response.ok) return;
        const data = (await response.json()) as { weather: Weather | null };
        if (!cancelled && data.weather) setWeather(data.weather);
      } catch {
        // keep the last reading
      }
    };
    void load();
    const id = window.setInterval(load, 10 * 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  if (!weather) return null;
  const Icon = ICONS[weather.icon];
  const rain = weather.rainChanceNext3h >= 30;

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label={open ? "Ocultar detalle del clima" : "Ver detalle del clima"}
        className="pointer-events-auto flex touch-manipulation items-center gap-1 rounded-full border border-border/40 bg-background/70 px-2 py-0.5 text-[11px] text-muted-foreground shadow-sm backdrop-blur-xl md:gap-1.5 md:px-3 md:py-1 md:pointer-events-none"
      >
        <Icon className="size-3.5 shrink-0 md:size-4" />
        <span className="text-foreground">{weather.temperature}°</span>
        <span className="hidden md:inline">{weather.label}</span>
        <span className="hidden items-center gap-0.5 md:flex">
          <Wind className="size-3" />
          {weather.windKmh}
        </span>
        {rain && (
          <span className="hidden text-sky-600 md:inline dark:text-sky-400">
            Lluvia {weather.rainChanceNext3h}%
          </span>
        )}
      </button>
      {open && (
        <dl className="pointer-events-auto mt-1.5 grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 rounded-xl border border-border/40 bg-background/90 px-2.5 py-1.5 text-[10px] shadow-sm backdrop-blur-xl md:hidden">
          <dt className="text-muted-foreground">Ahora</dt>
          <dd className="text-right text-foreground">{weather.label}</dd>
          <dt className="text-muted-foreground">Sensación</dt>
          <dd className="text-right text-foreground">{weather.feelsLike}°</dd>
          <dt className="text-muted-foreground">Viento</dt>
          <dd className="text-right text-foreground">{weather.windKmh} km/h</dd>
          <dt className="text-muted-foreground">Lluvia próx. 3 h</dt>
          <dd className="text-right text-foreground">{weather.rainChanceNext3h}%</dd>
          <dt className="text-muted-foreground">Precipitación</dt>
          <dd className="text-right text-foreground">{weather.precipitation} mm</dd>
        </dl>
      )}
    </div>
  );
}
