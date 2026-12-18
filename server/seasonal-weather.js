import networkConfig from "../network.config.json" with { type: "json" };

const seasonalCache = new Map();
const seasonalRequests = new Map();
const cacheDurationMs = 6 * 60 * 60 * 1000;
const maxCacheEntries = 128;

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isNullableNumberArray(value) {
  return Array.isArray(value) && value.every((item) => item === null || typeof item === "number");
}

function validateSeasonalData(data) {
  const daily = data?.daily;
  const monthly = data?.monthly;
  if (!isStringArray(daily?.time) || !daily.time.length ||
      !isNullableNumberArray(daily.weather_code) ||
      !isNullableNumberArray(daily.temperature_2m_max) ||
      !isNullableNumberArray(daily.temperature_2m_min) ||
      !isNullableNumberArray(daily.precipitation_sum) ||
      !isStringArray(monthly?.time) || !monthly.time.length ||
      !isNullableNumberArray(monthly.temperature_2m_mean) ||
      !isNullableNumberArray(monthly.temperature_2m_anomaly) ||
      !isNullableNumberArray(monthly.precipitation_mean) ||
      !isNullableNumberArray(monthly.precipitation_anomaly) ||
      daily.weather_code.length !== daily.time.length ||
      daily.temperature_2m_max.length !== daily.time.length ||
      daily.temperature_2m_min.length !== daily.time.length ||
      daily.precipitation_sum.length !== daily.time.length ||
      monthly.temperature_2m_mean.length !== monthly.time.length ||
      monthly.temperature_2m_anomaly.length !== monthly.time.length ||
      monthly.precipitation_mean.length !== monthly.time.length ||
      monthly.precipitation_anomaly.length !== monthly.time.length) {
    throw new Error("Open-Meteo returned incomplete seasonal forecast data.");
  }
}

export async function fetchSeasonalForecast(latitude, longitude, fetchImpl = globalThis.fetch) {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new RangeError("Seasonal forecast coordinates are invalid.");
  }
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A fetch implementation is required.");
  }

  const roundedLatitude = Number(latitude.toFixed(4));
  const roundedLongitude = Number(longitude.toFixed(4));
  const cacheKey = `${roundedLatitude},${roundedLongitude}`;
  const now = Date.now();
  const cached = seasonalCache.get(cacheKey);
  if (cached && cached.expiresAt > now) return cached.data;
  if (cached) seasonalCache.delete(cacheKey);
  const pending = seasonalRequests.get(cacheKey);
  if (pending) return pending;

  const request = (async () => {
    const params = new URLSearchParams({
      latitude: String(roundedLatitude),
      longitude: String(roundedLongitude),
      daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum",
      monthly: "temperature_2m_mean,temperature_2m_anomaly,precipitation_mean,precipitation_anomaly",
      timezone: "auto",
    });
    const response = await fetchImpl(
      `${networkConfig.providers.openMeteoSeasonal}/v1/seasonal?${params}`,
      { signal: AbortSignal.timeout(10_000) },
    );
    if (!response.ok) {
      throw new Error(`Open-Meteo seasonal forecast returned ${response.status}.`);
    }

    const data = await response.json();
    if (data?.error) {
      throw new Error(data.reason || "Open-Meteo seasonal forecast is unavailable.");
    }
    validateSeasonalData(data);

    if (seasonalCache.size >= maxCacheEntries) {
      const oldestKey = seasonalCache.keys().next().value;
      if (oldestKey !== undefined) seasonalCache.delete(oldestKey);
    }
    seasonalCache.set(cacheKey, { data, expiresAt: Date.now() + cacheDurationMs });
    return data;
  })();
  seasonalRequests.set(cacheKey, request);
  try {
    return await request;
  } finally {
    if (seasonalRequests.get(cacheKey) === request) seasonalRequests.delete(cacheKey);
  }
}
