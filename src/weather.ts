import networkConfig from "../network.config.json";
import { apiUrl } from "./apiClient";

export type Place = {
  name: string;
  latitude: number;
  longitude: number;
  region?: string;
  historicalClimateAvailable?: boolean;
};

export type WeatherData = {
  latitude: number;
  longitude: number;
  timezone: string;
  current: {
    time: string;
    temperature_2m: number;
    relative_humidity_2m: number;
    apparent_temperature: number;
    is_day: number;
    precipitation: number;
    weather_code: number;
    wind_speed_10m: number;
    wind_direction_10m: number;
    pressure_msl: number;
    cloud_cover: number;
  };
  hourly: {
    time: string[];
    temperature_2m: (number | null)[];
    apparent_temperature: (number | null)[];
    precipitation_probability: (number | null)[];
    precipitation: (number | null)[];
    weather_code: (number | null)[];
    wind_speed_10m: (number | null)[];
    wind_direction_10m: (number | null)[];
    relative_humidity_2m: (number | null)[];
  };
  daily: {
    time: string[];
    weather_code: (number | null)[];
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    precipitation_probability_max: (number | null)[];
    precipitation_sum: (number | null)[];
    wind_speed_10m_max: (number | null)[];
    wind_direction_10m_dominant: (number | null)[];
    sunrise: string[];
    sunset: string[];
    uv_index_max: (number | null)[];
  };
};

export type SeasonalWeatherData = {
  latitude: number;
  longitude: number;
  elevation: number;
  timezone: string;
  daily: {
    time: string[];
    weather_code: (number | null)[];
    temperature_2m_max: (number | null)[];
    temperature_2m_min: (number | null)[];
    precipitation_sum: (number | null)[];
  };
  monthly: {
    time: string[];
    temperature_2m_mean: (number | null)[];
    temperature_2m_anomaly: (number | null)[];
    precipitation_mean: (number | null)[];
    precipitation_anomaly: (number | null)[];
  };
};

export type WeatherCondition = { label: string; icon: string };
export type MapWeatherPoint = {
  place: Place;
  temperature: number | null;
  rainfall: number | null;
  windSpeed: number | null;
  cloudCover: number | null;
};

export function getCondition(code: number, isDay = true): WeatherCondition {
  if (code === 0) return { label: "Clear sky", icon: isDay ? "☀" : "☾" };
  if (code === 1) return { label: "Mainly clear", icon: isDay ? "🌤" : "☁" };
  if (code === 2) return { label: "Partly cloudy", icon: "⛅" };
  if (code === 3) return { label: "Overcast", icon: "☁" };
  if ([45, 48].includes(code)) return { label: "Fog", icon: "〰" };
  if ([51, 53, 55, 56, 57].includes(code)) return { label: "Drizzle", icon: "🌦" };
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { label: "Rain", icon: "🌧" };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { label: "Snow", icon: "❄" };
  if ([95, 96, 99].includes(code)) return { label: "Thunderstorm", icon: "⛈" };
  return { label: "Conditions unavailable", icon: "☁" };
}

export function getCardinal(degrees: number): string {
  return ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"][
    Math.round(degrees / 22.5) % 16
  ];
}

export function toDateLabel(date: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, { timeZone: "UTC", ...options })
    .format(new Date(`${date}T12:00:00Z`));
}

export const initialPlace: Place = {
  name: "Claveria",
  latitude: 8.6119415,
  longitude: 124.8933887,
  region: "Claveria, Misamis Oriental",
};

export const claveriaBarangays: Place[] = [
  { name: "Ani-e", latitude: 8.6107676, longitude: 124.8690996 },
  { name: "Aposkahoy", latitude: 8.6894138, longitude: 124.9938775 },
  { name: "Bulahan", latitude: 8.7181646, longitude: 124.926504 },
  { name: "Cabacungan", latitude: 8.6350896, longitude: 124.807441 },
  { name: "Pelaez", latitude: 8.7045626, longitude: 124.9522689 },
  { name: "Gumaod", latitude: 8.6557078, longitude: 124.8091451 },
  { name: "Hinaplanan", latitude: 8.6449684, longitude: 124.8386122 },
  { name: "Kalawitan", latitude: 8.6234889, longitude: 124.829785 },
  { name: "Lanise", latitude: 8.6295015, longitude: 124.951256 },
  { name: "Luna", latitude: 8.6382579, longitude: 124.9303221 },
  { name: "Madaguing", latitude: 8.669542, longitude: 124.8816168 },
  { name: "Malagana", latitude: 8.6903022, longitude: 124.9528506 },
  { name: "Minalwang", latitude: 8.6674387, longitude: 125.1404276 },
  { name: "Mat-i", latitude: 8.6329945, longitude: 124.9857728 },
  { name: "Panampawan", latitude: 8.656079, longitude: 124.9037888 },
  { name: "Pambugas", latitude: 8.6982747, longitude: 124.9635091 },
  { name: "Patrocenio", latitude: 8.6102433, longitude: 124.8452824 },
  { name: "Plaridel", latitude: 8.6698952, longitude: 124.8166342 },
  { name: "Poblacion", latitude: 8.6118027, longitude: 124.892345 },
  { name: "Punong", latitude: 8.5919852, longitude: 124.8455107 },
  { name: "Rizal", latitude: 8.6547108, longitude: 124.8851832 },
  { name: "Santa Cruz", latitude: 8.6020827, longitude: 124.917633 },
  { name: "Tamboboan", latitude: 8.6441774, longitude: 124.9134571 },
  { name: "Tipolohon", latitude: 8.7109947, longitude: 124.9267709 },
].map((place) => ({ ...place, region: "Claveria, Misamis Oriental" }));

export const claveriaPlaces: Place[] = [initialPlace, ...claveriaBarangays];

export function findClaveriaPlace(name: string | undefined, places: Place[] = claveriaPlaces): Place | undefined {
  return places.find((place) => place.name.toLowerCase() === name?.trim().toLowerCase());
}

export function temperature(value: number, units: string): number {
  return units === "imperial" ? value * 9 / 5 + 32 : value;
}

export function speed(value: number, units: string): number {
  return units === "imperial" || units === "hybrid" ? value * 0.621371 : value;
}

export function rainfall(value: number, units: string): number {
  return units === "imperial" ? value / 25.4 : value;
}

export function pressure(value: number, units: string): number {
  return units === "imperial" ? value / 33.8639 : value;
}

export function pressureUnit(units: string): string {
  return units === "imperial" ? "inHg" : "hPa";
}

export function cardinalOrDegrees(value: number, mode: string): string {
  return mode === "degrees" ? `${Math.round(value)}°` : getCardinal(value);
}

export function tempUnit(units: string): string {
  return units === "imperial" ? "°F" : "°C";
}

export function speedUnit(units: string): string {
  return units === "imperial" || units === "hybrid" ? "mph" : "km/h";
}

export function rainUnit(units: string): string {
  return units === "imperial" ? "in" : "mm";
}

export function parseWeatherTime(value: string): Date {
  const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
  return new Date(hasTimezone ? value : `${value}Z`);
}

export function formatWeatherTime(value: string, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    hour: "numeric",
    ...options,
  }).format(parseWeatherTime(value));
}

export function formatTemperature(value: number, units: string): string {
  return `${Math.round(temperature(value, units))}°`;
}

export async function fetchWeather(place: Place): Promise<WeatherData> {
  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
    current: [
      "temperature_2m", "relative_humidity_2m", "apparent_temperature", "is_day",
      "precipitation", "weather_code", "wind_speed_10m", "wind_direction_10m",
      "pressure_msl", "cloud_cover",
    ].join(","),
    hourly: [
      "temperature_2m", "apparent_temperature", "precipitation_probability",
      "precipitation", "weather_code", "wind_speed_10m", "wind_direction_10m", "relative_humidity_2m",
    ].join(","),
    daily: [
      "weather_code", "temperature_2m_max", "temperature_2m_min",
      "precipitation_probability_max", "precipitation_sum", "wind_speed_10m_max",
      "wind_direction_10m_dominant", "sunrise", "sunset", "uv_index_max",
    ].join(","),
    temperature_unit: "celsius",
    wind_speed_unit: "kmh",
    precipitation_unit: "mm",
    timezone: "auto",
    forecast_days: "16",
  });
  const response = await fetch(`${networkConfig.providers.openMeteoForecast}/v1/forecast?${params}`);
  if (!response.ok) throw new Error(`Weather provider returned ${response.status}. Please try again shortly.`);
  const data = await response.json() as WeatherData & { error?: boolean; reason?: string };
  if (data.error) throw new Error(data.reason || "Weather data is temporarily unavailable.");
  return data;
}

export async function fetchSeasonalWeather(place: Place): Promise<SeasonalWeatherData> {
  const params = new URLSearchParams({
    latitude: String(place.latitude),
    longitude: String(place.longitude),
  });
  const response = await fetch(apiUrl(`/api/weather/seasonal?${params}`), { credentials: "include" });
  if (!response.ok) {
    const result = await response.json().catch(() => ({})) as { error?: string };
    throw new Error(result.error || `Seasonal forecast request returned ${response.status}. Please try again shortly.`);
  }
  const data = await response.json() as SeasonalWeatherData & { error?: boolean; reason?: string };
  if (data.error) throw new Error(data.reason || "Seasonal forecast data is temporarily unavailable.");
  const monthly = data.monthly;
  if (!monthly || !Array.isArray(monthly.time) || !monthly.time.length ||
      !Array.isArray(monthly.temperature_2m_mean) || !Array.isArray(monthly.temperature_2m_anomaly) ||
      !Array.isArray(monthly.precipitation_mean) || !Array.isArray(monthly.precipitation_anomaly) ||
      monthly.temperature_2m_mean.length !== monthly.time.length ||
      monthly.temperature_2m_anomaly.length !== monthly.time.length ||
      monthly.precipitation_mean.length !== monthly.time.length ||
      monthly.precipitation_anomaly.length !== monthly.time.length) {
    throw new Error("Seasonal forecast data was incomplete. Please try again shortly.");
  }
  const daily = data.daily;
  if (!daily || !Array.isArray(daily.time) || !daily.time.length ||
      !Array.isArray(daily.weather_code) || !Array.isArray(daily.temperature_2m_max) ||
      !Array.isArray(daily.temperature_2m_min) || !Array.isArray(daily.precipitation_sum) ||
      daily.weather_code.length !== daily.time.length ||
      daily.temperature_2m_max.length !== daily.time.length ||
      daily.temperature_2m_min.length !== daily.time.length ||
      daily.precipitation_sum.length !== daily.time.length) {
    throw new Error("Seasonal daily forecast data was incomplete. Please try again shortly.");
  }
  return data;
}

export async function fetchMapWeather(barangays: Place[] = claveriaBarangays): Promise<MapWeatherPoint[]> {
  if (!barangays.length) return [];
  const params = new URLSearchParams({
    latitude: barangays.map((place) => place.latitude).join(","),
    longitude: barangays.map((place) => place.longitude).join(","),
    current: "temperature_2m,wind_speed_10m,cloud_cover",
    hourly: "precipitation",
    forecast_hours: "6",
    timezone: "Asia/Manila",
  });
  const response = await fetch(`${networkConfig.providers.openMeteoForecast}/v1/forecast?${params}`);
  if (!response.ok) throw new Error(`Weather map data returned ${response.status}. Please try again shortly.`);
  const result = await response.json() as {
    error?: boolean;
    reason?: string;
    latitude?: number;
    current?: {
      time: string;
      temperature_2m: number | null;
      wind_speed_10m: number | null;
      cloud_cover: number | null;
    };
    hourly?: { time: string[]; precipitation: (number | null)[] };
  } | {
    error?: boolean;
    reason?: string;
    latitude: number;
    current: {
      time: string;
      temperature_2m: number | null;
      wind_speed_10m: number | null;
      cloud_cover: number | null;
    };
    hourly: { time: string[]; precipitation: (number | null)[] };
  }[];
  if (!Array.isArray(result) && result.error) {
    throw new Error(result.reason || "Weather map data is temporarily unavailable.");
  }
  const locations = Array.isArray(result) ? result : [result];
  if (locations.length !== barangays.length) {
    throw new Error("Weather map data was incomplete. Please try again shortly.");
  }
  return locations.map((location, index) => {
    const hourly = location.hourly;
    const firstFutureHour = hourly?.time.findIndex((time) => time >= (location.current?.time || ""));
    const rainfallValues = firstFutureHour === undefined || firstFutureHour < 0
      ? []
      : (hourly?.precipitation.slice(firstFutureHour, firstFutureHour + 3) || []);
    const validRainfall = rainfallValues.filter((value): value is number => value !== null);
    return {
      place: barangays[index],
      temperature: location.current?.temperature_2m ?? null,
      rainfall: rainfallValues.length === 3 && validRainfall.length === 3
        ? validRainfall.reduce((sum, value) => sum + value, 0)
        : null,
      windSpeed: location.current?.wind_speed_10m ?? null,
      cloudCover: location.current?.cloud_cover ?? null,
    };
  });
}

export async function searchPlaces(query: string, places: Place[] = claveriaPlaces): Promise<Place[]> {
  const search = query.toLowerCase()
    .replace(/\b(claveria|misamis oriental|philippines)\b/g, " ")
    .replace(/[,.]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!search) return [initialPlace];
  return places.filter((place) => place.name.toLowerCase().includes(search));
}
