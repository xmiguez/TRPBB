export type Weather = {
  temperature: number;
  feelsLike: number;
  windKmh: number;
  precipitation: number;
  label: string;
  icon: "sun" | "moon" | "cloud-sun" | "cloud" | "fog" | "rain" | "snow" | "storm";
  /** Highest chance of rain over the next 3 hours, in percent. */
  rainChanceNext3h: number;
  updatedAt: string;
};

export function describeWeatherCode(
  code: number,
  isDay: boolean
): { label: string; icon: Weather["icon"] } {
  if (code === 0) return { label: "Despejado", icon: isDay ? "sun" : "moon" };
  if (code <= 2) return { label: "Poco nublado", icon: isDay ? "cloud-sun" : "cloud" };
  if (code === 3) return { label: "Nublado", icon: "cloud" };
  if (code === 45 || code === 48) return { label: "Niebla", icon: "fog" };
  if (code >= 51 && code <= 57) return { label: "Llovizna", icon: "rain" };
  if (code >= 61 && code <= 67) return { label: "Lluvia", icon: "rain" };
  if (code >= 71 && code <= 77) return { label: "Nieve", icon: "snow" };
  if (code >= 80 && code <= 82) return { label: "Chubascos", icon: "rain" };
  if (code === 85 || code === 86) return { label: "Nieve", icon: "snow" };
  if (code >= 95) return { label: "Tormenta", icon: "storm" };
  return { label: "Nublado", icon: "cloud" };
}

type OpenMeteo = {
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    precipitation?: number;
    weather_code?: number;
    wind_speed_10m?: number;
    is_day?: number;
  };
  hourly?: { time?: string[]; precipitation_probability?: number[] };
};

export function parseWeather(data: OpenMeteo): Weather | null {
  const current = data.current;
  if (
    !current ||
    typeof current.temperature_2m !== "number" ||
    typeof current.weather_code !== "number"
  ) {
    return null;
  }
  const { label, icon } = describeWeatherCode(current.weather_code, current.is_day !== 0);

  const times = data.hourly?.time ?? [];
  const chances = data.hourly?.precipitation_probability ?? [];
  const now = current.time ?? "";
  const start = Math.max(0, times.findIndex((time) => time >= now.slice(0, 13)));
  const next = chances.slice(start, start + 3).filter((value) => Number.isFinite(value));

  return {
    temperature: Math.round(current.temperature_2m),
    feelsLike: Math.round(current.apparent_temperature ?? current.temperature_2m),
    windKmh: Math.round(current.wind_speed_10m ?? 0),
    precipitation: current.precipitation ?? 0,
    label,
    icon,
    rainChanceNext3h: next.length ? Math.max(...next) : 0,
    updatedAt: new Date().toISOString(),
  };
}
