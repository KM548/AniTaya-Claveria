import assert from "node:assert/strict";
import test from "node:test";
import { fetchWeatherForecast } from "./weather-forecast.js";

function weatherFixture() {
  return {
    current: { time: "2026-12-16T12:00", temperature_2m: 28 },
    hourly: {
      time: ["2026-12-16T12:00"],
      temperature_2m: [28],
      apparent_temperature: [30],
      precipitation_probability: [35],
      precipitation: [0],
      relative_humidity_2m: [75],
      wind_speed_10m: [8],
      wind_direction_10m: [90],
      weather_code: [2],
    },
    daily: {
      time: ["2026-12-16"],
      weather_code: [2],
      temperature_2m_mean: [27],
      temperature_2m_max: [30],
      temperature_2m_min: [24],
      relative_humidity_2m_mean: [75],
      precipitation_probability_max: [40],
      precipitation_sum: [1],
      uv_index_max: [8],
      sunrise: ["2026-12-16T06:00"],
      sunset: ["2026-12-16T17:30"],
    },
  };
}

test("shares and caches a validated forecast for rounded farm coordinates", async () => {
  const fixture = weatherFixture();
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { ok: true, json: async () => fixture };
  };

  const [first, second] = await Promise.all([
    fetchWeatherForecast(8.53721, 124.80981, fetchImpl),
    fetchWeatherForecast(8.53724, 124.80984, fetchImpl),
  ]);
  const cached = await fetchWeatherForecast(8.53721, 124.80981, fetchImpl);

  assert.equal(first, fixture);
  assert.equal(second, fixture);
  assert.equal(cached, fixture);
  assert.equal(urls.length, 1);
  const request = new URL(urls[0]);
  assert.equal(request.searchParams.get("latitude"), "8.5372");
  assert.equal(request.searchParams.get("longitude"), "124.8098");
  assert.equal(request.searchParams.get("forecast_days"), "16");
});

test("rejects unsuccessful or malformed provider responses without caching", async () => {
  await assert.rejects(
    fetchWeatherForecast(9.1372, 124.1098, async () => ({
      ok: false,
      status: 503,
    })),
    /returned 503/,
  );
  await assert.rejects(
    fetchWeatherForecast(9.1372, 124.1098, async () => ({
      ok: true,
      json: async () => ({ error: true, reason: "Provider unavailable" }),
    })),
    /Provider unavailable/,
  );
  await assert.rejects(
    fetchWeatherForecast(9.1372, 124.1098, async () => ({
      ok: true,
      json: async () => ({ current: {}, hourly: {}, daily: {} }),
    })),
    /incomplete daily or hourly weather data/,
  );
});
