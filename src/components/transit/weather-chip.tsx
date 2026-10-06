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
    <div
      className={className}
      title={`Sensación ${weather.feelsLike}° · viento ${weather.windKmh} km/h`}
    >
      <Icon className="size-4 shrink-0" />
      <span className="text-foreground">{weather.temperature}°</span>
      <span>{weather.label}</span>
      <span className="flex items-center gap-0.5">
        <Wind className="size-3" />
        {weather.windKmh}
      </span>
      {rain && <span className="text-sky-600 dark:text-sky-400">Lluvia {weather.rainChanceNext3h}%</span>}
    </div>
  );
}
