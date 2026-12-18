import networkConfig from "../network.config.json" with { type: "json" };

const forecastCache = new Map();
const forecastRequests = new Map();
const cacheDurationMs = 5 * 60 * 1000;
const maxCacheEntries = 128;

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isNullableNumberArray(value) {
  return Array.isArray(value) && value.every((item) => item === null || typeof item === "number");
}

function validateWeatherData(data) {
  const hourly = data?.hourly;
  const daily = data?.daily;
  const current = data?.current;
  const dailyFields = [
    "weather_code",
    "temperature_2m_mean",
    "temperature_2m_max",
    "temperature_2m_min",
    "relative_humidity_2m_mean",
    "precipitation_probability_max",
    "precipitation_sum",
    "uv_index_max",
  ];
  const hourlyFields = [
    "temperature_2m",
    "apparent_temperature",
    "precipitation_probability",
    "precipitation",
    "relative_humidity_2m",
    "wind_speed_10m",
    "wind_direction_10m",
    "weather_code",
  ];
  if (!current || typeof current.time !== "string" ||
      !isStringArray(hourly?.time) || !hourly.time.length ||
      !isStringArray(daily?.time) || !daily.time.length ||
      !isStringArray(daily.sunrise) || !isStringArray(daily.sunset) ||
      daily.sunrise.length !== daily.time.length ||
      daily.sunset.length !== daily.time.length ||
      dailyFields.some((field) =>
        !isNullableNumberArray(daily[field]) ||
        daily[field].length !== daily.time.length) ||
      hourlyFields.some((field) =>
        !isNullableNumberArray(hourly[field]) ||
        hourly[field].length !== hourly.time.length)) {
    throw new Error("Open-Meteo returned incomplete daily or hourly weather data.");
  }
}

export async function fetchWeatherForecast(
  latitude,
  longitude,
  fetchImpl = globalThis.fetch,
) {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new RangeError("Weather forecast coordinates are invalid.");
  }
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A fetch implementation is required.");
  }

  const roundedLatitude = Number(latitude.toFixed(4));
  const roundedLongitude = Number(longitude.toFixed(4));
  const cacheKey = `${roundedLatitude},${roundedLongitude}`;
  const now = Date.now();
  const cached = forecastCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.data;
  if (cached) forecastCache.delete(cacheKey);
  const pending = forecastRequests.get(cacheKey);
  if (pending) return pending;

  const request = (async () => {
    const params = new URLSearchParams({
      latitude: String(roundedLatitude),
      longitude: String(roundedLongitude),
      current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,cloud_cover,pressure_msl",
      hourly: "temperature_2m,apparent_temperature,precipitation_probability,precipitation,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code",
      daily: "weather_code,temperature_2m_mean,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,precipitation_probability_max,precipitation_sum,uv_index_max,sunrise,sunset",
      temperature_unit: "celsius",
      wind_speed_unit: "kmh",
      precipitation_unit: "mm",
      timezone: "auto",
      forecast_days: "16",
    });
    const response = await fetchImpl(
      `${networkConfig.providers.openMeteoForecast}/v1/forecast?${params}`,
      { signal: AbortSignal.timeout(15_000) },
    );
    if (!response.ok) {
      throw new Error(`Open-Meteo weather forecast returned ${response.status}.`);
    }

    const data = await response.json();
    if (data?.error) {
      throw new Error(data.reason || "Open-Meteo weather forecast is unavailable.");
    }
    validateWeatherData(data);

    if (forecastCache.size >= maxCacheEntries) {
      const oldestKey = forecastCache.keys().next().value;
      if (oldestKey !== undefined) forecastCache.delete(oldestKey);
    }
    forecastCache.set(cacheKey, { data, expiresAt: Date.now() + cacheDurationMs });
    return data;
  })();
  forecastRequests.set(cacheKey, request);
  try {
    return await request;
  } finally {
    if (forecastRequests.get(cacheKey) === request) forecastRequests.delete(cacheKey);
  }
}
