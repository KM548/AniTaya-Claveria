import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultCropRecommendationConfig,
  generateCropRecommendations,
  resolveCropRecommendationConfig,
} from "./crop-recommendation.js";

function cornCrop() {
  return {
    id: "corn",
    name: "Corn",
    note: "Planning profile",
    algorithmData: {
      crop_name: "Corn",
      crop_type: "Grain Corn",
      maturity: { min_days: 3, reference_days: 3, max_days: 3 },
      rainfall: { philippine_guide_optimum_min_mm: 20, philippine_guide_optimum_max_mm: 30 },
      dry_spell: {
        rainfall_threshold_mm: 1,
        low_risk_max_days: 3,
        moderate_risk_max_days: 6,
        high_risk_max_days: 9,
        very_high_risk_max_days: 14,
        severe_risk_min_days: 15,
      },
      temperature: {
        base_min_c: 8,
        preferred_day_min_c: 20,
        preferred_day_max_c: 30,
        preferred_night_min_c: 15,
        preferred_night_max_c: 25,
        heat_warning_c: 35,
        severe_heat_warning_c: 40,
      },
      humidity: { monitor_min_percent: 40, monitor_max_percent: 80 },
      critical_growth_stages: ["pollination"],
      drought_sensitivity: "medium",
      waterlogging_sensitivity: "high",
      data_basis: "Example profile; not locally validated.",
    },
  };
}

function forecast(dates = ["2026-12-16", "2026-12-17"]) {
  const daily = {
    time: dates,
    temperature_2m_mean: [27, 26],
    temperature_2m_max: [29, 28],
    temperature_2m_min: [22, 21],
    precipitation_sum: [12, 12],
    relative_humidity_2m_mean: [70, 72],
    weather_code: [2, 2],
  };
  return { daily };
}

function climate(normal = true) {
  return {
    coverage: "2006-01-01 to 2026-12-14",
    calculationMetadata: { version: 2, calculationDate: "2026-12-15T00:00:00.000Z" },
    pagasaOutlookSourceIssue: "2026-11-25",
    pagasaGeographicCoverage: "Misamis Oriental (province-level)",
    dailyNormals: normal
      ? [{
        month: 12,
        day: 18,
        averageTemperatureC: 27,
        averageMinimumTemperatureC: 22,
        averageMaximumTemperatureC: 29,
        averageRainfallMm: 4,
        averageHumidityPercent: 70,
        averageWeatherCode: 2,
        observationCounts: { rainfallMm: 20 },
      }]
      : [],
    actualDaily: [],
    monthlyOutlook: [{
      monthKey: "2026-12",
      rainfallPercentOfNormal: 50,
      rainfallClassification: "Below normal",
      forecastMeanRainfallMm: 151.3,
      historicalAverageRainfallMm: 218,
      estimatedMonthlyRainfallMm: 109,
      geographicCoverage: "Misamis Oriental (province-level)",
      sourceIssue: "2026-11-25",
    }],
  };
}

function calculate({
  historicalClimate = climate(),
  weather = forecast(),
  config = defaultCropRecommendationConfig,
} = {}) {
  return generateCropRecommendations({
    crops: [cornCrop()],
    barangay: "Sample Barangay",
    farmerId: "farmer-1",
    plantingDate: "2026-12-16",
    historicalClimate,
    weather,
    config,
    now: new Date("2026-12-15T12:00:00.000Z"),
  });
}

test("scores a complete growing period using API dates and PAGASA-adjusted daily normals", () => {
  const result = calculate();
  const corn = result.recommendations[0];

  assert.equal(result.barangay, "Sample Barangay");
  assert.equal(corn.expectedRainfallMm, 26);
  assert.equal(corn.suitabilityScore, 100);
  assert.equal(corn.suitabilityClassification, "Highly Suitable");
  assert.equal(corn.maturityDate, "2026-12-19");
  assert.equal(corn.dataCompleteness.apiForecastDays, 2);
  assert.equal(corn.dataCompleteness.historicalEstimateDays, 1);
  assert.equal(corn.dataCompleteness.coveragePercent, 100);
  assert.deepEqual(
    corn.weatherDaysUsed.dailySourceTimeline.map((day) => day.source),
    ["api_forecast", "api_forecast", "historical_based_estimate"],
  );
  assert.equal(
    corn.weatherDaysUsed.dailySourceTimeline[2].pagasaRainfallAdjustmentPercent,
    50,
  );
  assert.equal(corn.weatherDaysUsed.pagasaMonths[0].geographicCoverage, "Misamis Oriental (province-level)");
  assert.match(corn.risks.join(" "), /not guaranteed future weather/);
});

test("missing daily values reduce coverage and rainfall points", () => {
  const config = {
    ...defaultCropRecommendationConfig,
    minimumCoveragePercent: 80,
  };
  const result = calculate({
    historicalClimate: climate(false),
    config,
  });
  const corn = result.recommendations[0];

  assert.equal(corn.expectedRainfallMm, null);
  assert.equal(corn.availableDaysRainfallTotalMm, 24);
  assert.equal(corn.dataCompleteness.validRainfallDays, 2);
  assert.equal(corn.dataCompleteness.missingDays, 1);
  assert.equal(corn.dataCompleteness.coveragePercent, 67);
  assert.equal(corn.suitabilityScore, null);
  assert.equal(corn.suitabilityClassification, "Insufficient data");
  assert.equal(corn.factorScores.rainfall.coveragePercent, 67);
  assert.ok(corn.factorScores.rainfall.points < corn.factorScores.rainfall.maximumPoints);
  assert.ok(corn.risks.some((risk) => risk.includes("missing weather data")));
});

test("scores a sufficiently covered cycle when only some rainfall days are valid", () => {
  const result = calculate({ historicalClimate: climate(false) });
  const corn = result.recommendations[0];

  assert.equal(corn.expectedRainfallMm, null);
  assert.equal(corn.availableDaysRainfallTotalMm, 24);
  assert.equal(corn.dataCompleteness.coveragePercent, 67);
  assert.equal(corn.factorScores.rainfall.coveragePercent, 67);
  assert.equal(typeof corn.factorScores.rainfall.points, "number");
  assert.equal(typeof corn.suitabilityScore, "number");
  assert.match(corn.reasons[0], /proportional crop-guide range/);
  assert.ok(corn.risks.some((risk) => risk.includes("valid daily records only")));
});

test("rejects invalid scoring configuration and non-future planting dates", () => {
  assert.throws(
    () => resolveCropRecommendationConfig('{"weights":{"rainfall":80}}'),
    /must be non-negative and sum to 100/,
  );
  assert.throws(
    () => generateCropRecommendations({
      crops: [cornCrop()],
      barangay: "Sample Barangay",
      farmerId: "farmer-1",
      plantingDate: "2026-12-14",
      historicalClimate: climate(),
      weather: forecast(),
      now: new Date("2026-12-15T12:00:00.000Z"),
    }),
    /today or a future date/,
  );
});
