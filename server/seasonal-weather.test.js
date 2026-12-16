import assert from "node:assert/strict";
import test from "node:test";
import { fetchSeasonalForecast } from "./seasonal-weather.js";

function seasonalFixture() {
  return {
    daily: {
      time: ["2026-06-01"],
      weather_code: [2],
      temperature_2m_max: [29],
      temperature_2m_min: [23],
      precipitation_sum: [4],
    },
    monthly: {
      time: ["2026-06"],
      temperature_2m_mean: [26],
      temperature_2m_anomaly: [0.2],
      precipitation_mean: [180],
      precipitation_anomaly: [-5],
    },
  };
}

test("reuses the same seasonal snapshot for coordinates rounded to the same farm location", async () => {
  const fixture = seasonalFixture();
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { ok: true, json: async () => fixture };
  };

  const [first, second] = await Promise.all([
    fetchSeasonalForecast(14.53721, 124.00981, fetchImpl),
    fetchSeasonalForecast(14.53724, 124.00984, fetchImpl),
  ]);

  assert.equal(first, fixture);
  assert.equal(second, fixture);
  assert.equal(urls.length, 1);
  const request = new URL(urls[0]);
  assert.equal(request.searchParams.get("latitude"), "14.5372");
  assert.equal(request.searchParams.get("longitude"), "124.0098");
});

test("does not cache incomplete or unsuccessful provider responses", async () => {
  const fetchImpl = async () => ({ ok: false, status: 503 });

  await assert.rejects(
    fetchSeasonalForecast(15.1372, 124.1098, fetchImpl),
    /returned 503/,
  );
  await assert.rejects(
    fetchSeasonalForecast(15.1372, 124.1098, async () => ({
      ok: true,
      json: async () => ({ daily: {}, monthly: {} }),
    })),
    /incomplete seasonal forecast data/,
  );
});
